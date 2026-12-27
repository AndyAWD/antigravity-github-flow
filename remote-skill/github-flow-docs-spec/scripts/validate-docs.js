#!/usr/bin/env node
/* eslint-disable */
/* 雙模相容單一驗證與預檢 CLI（不使用靜態 import、export 或 require）。 */

/* __INLINED_DOCS_VALIDATORS__ */

const USAGE = `Usage:
  node scripts/validate-docs.js preflight [--repo <path>]
  node scripts/validate-docs.js commit [--file <path> | --text <str>]
  node scripts/validate-docs.js pr [--lang auto|zh-TW|en|bilingual] [--file <path> | --text <str>]
  node scripts/validate-docs.js release [--file <path> | --text <str>]

If neither --file nor --text is provided in commit/pr/release mode, content is read from stdin.`;

const DEFAULT_OFFICIAL_GH_PATH = '/opt/antigravity/bin/gh';

function parseArgs(argv) {
  if (argv[0] === '-h' || argv[0] === '--help') {
    return { help: true };
  }

  const mode = argv[0];
  let file = null;
  let text = null;
  let lang = 'auto';
  let repo = null;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--file') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --file.');
      }
      file = argv[++i];
    } else if (arg === '--text') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --text.');
      }
      text = argv[++i];
    } else if (arg === '--lang') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --lang.');
      }
      lang = argv[++i];
    } else if (arg === '--repo') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --repo.');
      }
      repo = argv[++i];
    } else if (arg === '-h' || arg === '--help') {
      return { help: true };
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (file !== null && text !== null) {
    throw new Error('Specify at most one of --file or --text.');
  }

  return { help: false, mode, file, text, lang, repo };
}

function isExecutableFile(fs, filePath) {
  if (!filePath) return false;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

function findExecutableOnPath(fs, pathMod, name) {
  const rawPath = process.env.PATH || '';
  const dirs = rawPath.split(pathMod.delimiter).filter(Boolean);
  const candidates = [name];

  if (process.platform === 'win32') {
    const rawExt = process.env.PATHEXT || '.EXE;.CMD;.BAT';
    const exts = rawExt
      .split(';')
      .map((e) => e.trim())
      .filter(Boolean);
    const lowerName = name.toLowerCase();
    for (const ext of exts) {
      if (!lowerName.endsWith(ext.toLowerCase())) {
        candidates.push(`${name}${ext}`);
      }
    }
  }

  for (const dir of dirs) {
    for (const candidateName of candidates) {
      const candidate = pathMod.join(dir, candidateName);
      if (isExecutableFile(fs, candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

function sanitizeOriginUrl(rawUrl) {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      parsed.username = '';
      parsed.password = '';
      return parsed.toString().replace(/\/$/, '') === trimmed.replace(/\/$/, '')
        ? trimmed
        : parsed.toString();
    } catch {
      return trimmed.replace(/^(https?:\/\/)[^/@]+@/i, '$1');
    }
  }

  if (/^ssh:\/\//i.test(trimmed)) {
    return trimmed.replace(/^(ssh:\/\/[^/:@]+):[^/@]+@/i, '$1@');
  }

  return trimmed;
}

function runCommandSafe(cp, bin, args, opts = {}) {
  try {
    const stdout = cp.execFileSync(bin, args, {
      encoding: 'utf8',
      timeout: opts.timeout || 10000,
      windowsHide: true,
      cwd: opts.cwd,
      env: opts.env || process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout: stdout || '', stderr: '' };
  } catch (err) {
    return {
      ok: false,
      stdout: err && typeof err.stdout === 'string' ? err.stdout : '',
      stderr: err && typeof err.stderr === 'string' ? err.stderr : '',
      message: err && err.message ? err.message : String(err),
    };
  }
}

function runGitReadOnly(cp, repoPath, args) {
  const env = Object.assign({}, process.env, {
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
  });
  return runCommandSafe(cp, 'git', ['-C', repoPath, '--no-optional-locks', ...args], { env, timeout: 10000 });
}

function inspectRepo(fs, pathMod, cp, repoArg, isRemoteAgent, usingOfficialLauncher, authenticated) {
  const resolved = pathMod.resolve(repoArg);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Invalid --repo path (does not exist): ${resolved}`);
  }
  const st = fs.statSync(resolved);
  if (!st.isDirectory()) {
    throw new Error(`Invalid --repo path (not a directory): ${resolved}`);
  }

  const isRepoRes = runGitReadOnly(cp, resolved, ['rev-parse', '--is-inside-work-tree']);
  if (!isRepoRes.ok || isRepoRes.stdout.trim() !== 'true') {
    return {
      path: resolved,
      isRepo: false,
      currentBranch: null,
      isProtectedBranch: false,
      hasTrackedChanges: false,
      originUrl: null,
      gitUserName: null,
      gitUserEmail: null,
      gitIdentityConfigured: false,
    };
  }

  const branchRes = runGitReadOnly(cp, resolved, ['symbolic-ref', '--short', 'HEAD']);
  const currentBranch = branchRes.ok && branchRes.stdout.trim() ? branchRes.stdout.trim() : null;
  const isProtectedBranch = currentBranch === 'main' || currentBranch === 'master';

  const statusRes = runGitReadOnly(cp, resolved, ['status', '--untracked-files=no', '--porcelain']);
  const hasTrackedChanges = Boolean(statusRes.ok && statusRes.stdout.trim().length > 0);

  const originRes = runGitReadOnly(cp, resolved, ['remote', 'get-url', 'origin']);
  const originUrl = originRes.ok && originRes.stdout.trim() ? sanitizeOriginUrl(originRes.stdout) : null;

  const userNameRes = runGitReadOnly(cp, resolved, ['config', '--get', 'user.name']);
  const userEmailRes = runGitReadOnly(cp, resolved, ['config', '--get', 'user.email']);
  const gitUserName = userNameRes.ok && userNameRes.stdout.trim() ? userNameRes.stdout.trim() : null;
  const gitUserEmail = userEmailRes.ok && userEmailRes.stdout.trim() ? userEmailRes.stdout.trim() : null;
  const gitIdentityConfigured = Boolean(gitUserName && gitUserEmail);

  const repoInfo = {
    path: resolved,
    isRepo: true,
    currentBranch,
    isProtectedBranch,
    hasTrackedChanges,
    originUrl,
    gitUserName,
    gitUserEmail,
    gitIdentityConfigured,
  };

  if (isRemoteAgent && usingOfficialLauncher && authenticated && !gitIdentityConfigured) {
    repoInfo.identityNote = '呼叫官方 gh 啟動器後會自動從已連線 GitHub 帳號補齊預設 user.name 與 user.email。';
  }

  return repoInfo;
}

function runPreflight(fs, pathMod, cp, repoArg) {
  const officialLauncherPath = process.env.AGF_REMOTE_GH_PATH || DEFAULT_OFFICIAL_GH_PATH;
  const proxyPath = findExecutableOnPath(fs, pathMod, 'agy-plugin-proxy');
  const proxyDetected = Boolean(proxyPath);
  const officialLauncherExists = isExecutableFile(fs, officialLauncherPath);

  const isRemoteAgent = Boolean(proxyDetected || officialLauncherExists);
  const environment = isRemoteAgent ? 'remote-agent' : 'local';

  let ghBinaryPath = null;
  let usingOfficialLauncher = false;
  if (isRemoteAgent) {
    if (officialLauncherExists) {
      ghBinaryPath = officialLauncherPath;
      usingOfficialLauncher = true;
    } else {
      ghBinaryPath = null;
      usingOfficialLauncher = false;
    }
  } else {
    ghBinaryPath = findExecutableOnPath(fs, pathMod, 'gh');
    usingOfficialLauncher = false;
  }

  const ghInstalled = Boolean(ghBinaryPath);
  let authenticated = false;
  let authMethod = 'none';
  let login = null;

  if (ghBinaryPath) {
    const ghEnv = Object.assign({}, process.env, {
      GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
      GH_PAGER: 'cat',
    });

    const statusRes = runCommandSafe(cp, ghBinaryPath, ['auth', 'status'], { env: ghEnv, timeout: 10000 });
    const combinedOutput = `${statusRes.stdout}\n${statusRes.stderr}`;

    if (statusRes.ok) {
      authenticated = true;
      authMethod = 'gh-auth-status';
      const accountMatch = /Logged in to github\.com (?:account|as) ([A-Za-z0-9-]+)/i.exec(combinedOutput);
      if (accountMatch) {
        login = accountMatch[1];
      } else {
        const userRes = runCommandSafe(cp, ghBinaryPath, ['api', 'user', '--jq', '.login'], {
          env: ghEnv,
          timeout: 10000,
        });
        const candidateLogin = userRes.stdout.trim();
        if (userRes.ok && /^[A-Za-z0-9-]+$/.test(candidateLogin)) {
          login = candidateLogin;
        }
      }
    } else if (/403|token is invalid/i.test(`${combinedOutput}\n${statusRes.message || ''}`)) {
      const userRes = runCommandSafe(cp, ghBinaryPath, ['api', 'user', '--jq', '.login'], {
        env: ghEnv,
        timeout: 10000,
      });
      const candidateLogin = userRes.stdout.trim();
      if (userRes.ok && /^[A-Za-z0-9-]+$/.test(candidateLogin)) {
        authenticated = true;
        authMethod = 'gh-api-user';
        login = candidateLogin;
      }
    }
  }

  let readyForGitHubWrites = false;
  let nextAction = 'install-github-plugin';
  let guidance = '';
  let localHint = null;

  if (isRemoteAgent) {
    if (!usingOfficialLauncher) {
      readyForGitHubWrites = false;
      nextAction = 'install-github-plugin';
      guidance =
        '偵測為 Remote Agents 環境，但找不到官方 GitHub 外掛啟動器。請前往 Plugins → GitHub 安裝或啟用官方外掛（請勿另行下載裸 gh 執行檔）；亦可選擇先輸出通過格式驗證的 Markdown 內容手動貼上。';
    } else if (!authenticated) {
      readyForGitHubWrites = false;
      nextAction = 'connect-github-plugin';
      guidance =
        '已偵測到官方 GitHub 外掛啟動器，但尚未完成帳號連線。請前往 Plugins → GitHub 連線帳號（請勿執行 gh auth login 或於對話貼上 Token）；亦可選擇先輸出通過格式驗證的 Markdown 內容手動貼上。';
    } else {
      readyForGitHubWrites = true;
      nextAction = 'ready';
      guidance = '官方 GitHub 外掛已就緒，可先驗證文件格式並呈現預覽確認，再執行 GitHub 寫入操作。';
    }
  } else {
    localHint = '目前為非 Remote Agents 環境；若本機已安裝 antigravity-github-flow 外掛，建議優先改用本機外掛指令與模型脈絡協定伺服器。';
    if (ghInstalled && authenticated) {
      readyForGitHubWrites = true;
      nextAction = 'ready-local';
      guidance = '目前為非 Remote Agents 環境，PATH 上的 gh 已登入；完成格式驗證與預覽確認後可執行寫入，或改用本機 antigravity-github-flow 外掛。';
    } else {
      readyForGitHubWrites = false;
      nextAction = 'use-local-plugin-or-markdown';
      guidance = '目前為非 Remote Agents 環境且 gh 尚未就緒；建議改用本機 antigravity-github-flow 外掛，或先輸出通過格式驗證的 Markdown 內容手動貼上。';
    }
  }

  const result = {
    environment,
    isRemoteAgent,
    proxyDetected,
    officialLauncherPath,
    usingOfficialLauncher,
    ghInstalled,
    ghBinaryPath,
    authenticated,
    authMethod,
    login,
    readyForGitHubWrites,
    nextAction,
    guidance,
  };

  if (localHint) {
    result.localHint = localHint;
  }

  if (repoArg !== null) {
    result.repo = inspectRepo(fs, pathMod, cp, repoArg, isRemoteAgent, usingOfficialLauncher, authenticated);
  }

  return result;
}

(async () => {
  const fs = await import('node:fs');
  const cp = await import('node:child_process');
  const pathMod = await import('node:path');

  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${USAGE}\n`);
    process.exit(1);
  }

  if (parsed.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }

  const { mode, lang, file, text, repo } = parsed;
  if (!['preflight', 'commit', 'pr', 'release'].includes(mode)) {
    process.stderr.write(`Unsupported mode: ${String(mode || '(none)')}\n\n${USAGE}\n`);
    process.exit(1);
  }

  if (mode === 'preflight') {
    if (file !== null || text !== null || lang !== 'auto') {
      process.stderr.write(`"preflight" only supports optional --repo <path>.\n\n${USAGE}\n`);
      process.exit(1);
    }
    try {
      const preflightResult = runPreflight(fs, pathMod, cp, repo);
      process.stdout.write(`${JSON.stringify(preflightResult, null, 2)}\n`);
      process.exit(0);
    } catch (err) {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
  }

  if (repo !== null) {
    process.stderr.write(`--repo is only supported in "preflight" mode.\n\n${USAGE}\n`);
    process.exit(1);
  }

  if (mode !== 'pr' && lang !== 'auto') {
    process.stderr.write(`--lang is only supported in "pr" mode.\n\n${USAGE}\n`);
    process.exit(1);
  }

  let content;
  try {
    if (text !== null) {
      content = text;
    } else if (file !== null) {
      content = fs.readFileSync(file, 'utf8');
    } else {
      content = fs.readFileSync(0, 'utf8');
    }
  } catch (err) {
    process.stderr.write(`Failed to read input: ${err.message}\n`);
    process.exit(1);
  }

  if (
    typeof validateCommitMessageFormat !== 'function' ||
    typeof validatePrBodyFormat !== 'function' ||
    typeof validateReleaseNotesFormat !== 'function'
  ) {
    process.stderr.write(
      'Validator functions are not inlined yet. Run "npm run build:remote-skill" and invoke dist/github-flow-docs-spec/scripts/validate-docs.js.\n'
    );
    process.exit(1);
  }

  let result;
  if (mode === 'commit') {
    result = validateCommitMessageFormat(content);
  } else if (mode === 'pr') {
    result = validatePrBodyFormat(content, lang);
  } else {
    result = validateReleaseNotesFormat(content);
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.valid ? 0 : 1);
})().catch((err) => {
  process.stderr.write(`${err && err.message ? err.message : String(err)}\n`);
  process.exit(1);
});
