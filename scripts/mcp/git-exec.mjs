import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_BUFFER = 10 * 1024 * 1024;

const NO_OPTIONAL_LOCKS_SUBCOMMANDS = new Set([
  'status',
  'diff',
  'diff-files',
  'diff-index',
  'ls-files',
  'log',
  'rev-parse',
  'rev-list',
  'show-ref',
  'merge-base',
  'merge-tree',
  'describe',
  'for-each-ref',
  'interpret-trailers',
]);

/**
 * 判斷指定的 Git 子指令是否應停用選用鎖定檔（避免唯讀查詢建立 .git/index.lock）。
 */
export function shouldDisableOptionalLocks(args, options = {}) {
  if (typeof options.noOptionalLocks === 'boolean') {
    return options.noOptionalLocks;
  }
  if (!Array.isArray(args) || args.length === 0) {
    return false;
  }
  if (args[0] === 'symbolic-ref') {
    return args.includes('--short') && !args.includes('-d') && !args.includes('--delete');
  }
  if (args[0] === 'reflog') {
    return args.length === 1 || args[1] === 'show' || args[1] === 'exists';
  }
  return NO_OPTIONAL_LOCKS_SUBCOMMANDS.has(args[0]);
}

/**
 * 組合傳遞給 git 執行檔的完整參數陣列。
 */
export function buildGitArgs(repoPath, args, options = {}) {
  const disableLocks = shouldDisableOptionalLocks(args, options);
  return disableLocks
    ? ['-C', repoPath, '--no-optional-locks', '-c', 'core.quotePath=false', ...args]
    : ['-C', repoPath, '-c', 'core.quotePath=false', ...args];
}

/**
 * 驗證並正規化工作區 Git 儲存庫根目錄絕對路徑。
 */
export function validateRepoPath(repoPath) {
  if (typeof repoPath !== 'string' || !repoPath.trim()) {
    throw new Error('repoPath is required and must be a non-empty string.');
  }
  const trimmed = repoPath.trim();
  if (!path.isAbsolute(trimmed)) {
    throw new Error(`repoPath must be an absolute path: ${trimmed}`);
  }
  const resolved = path.resolve(trimmed);
  if (!existsSync(resolved)) {
    throw new Error(`repoPath does not exist: ${resolved}`);
  }
  let st;
  try {
    st = statSync(resolved);
  } catch (err) {
    throw new Error(`Unable to stat repoPath ${resolved}: ${err.message}`);
  }
  if (!st.isDirectory()) {
    throw new Error(`repoPath must be a directory: ${resolved}`);
  }
  return resolved;
}

/**
 * 驗證 Git 分支或標籤名稱，阻擋命令列旗標注入與非法字元。
 */
export function assertSafeRefName(value, label = 'ref') {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  const trimmed = value.trim();
  if (trimmed.startsWith('-')) {
    throw new Error(`${label} must not start with "-": ${trimmed}`);
  }
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new Error(`${label} contains control characters or whitespace: ${trimmed}`);
  }
  if (
    trimmed.includes('..') ||
    trimmed.includes('@{') ||
    /[~^:?*\[\\]/.test(trimmed) ||
    trimmed.startsWith('/') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('.lock') ||
    trimmed.includes('//')
  ) {
    throw new Error(`${label} contains invalid ref characters: ${trimmed}`);
  }
  return trimmed;
}

/**
 * 驗證相對於 repoPath 的檔案路徑，防止路徑穿越或旗標注入。
 */
export function validateRelativeRepoFile(repoPath, filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Each file path must be a non-empty string.');
  }
  const trimmed = filePath.trim();
  if (trimmed.startsWith('-')) {
    throw new Error(`File path must not start with "-": ${trimmed}`);
  }
  if (path.isAbsolute(trimmed)) {
    const rel = path.relative(repoPath, path.resolve(trimmed));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`File path escapes repository root: ${trimmed}`);
    }
    return rel.split(path.sep).join('/');
  }
  const resolved = path.resolve(repoPath, trimmed);
  const rel = path.relative(repoPath, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`File path escapes repository root: ${trimmed}`);
  }
  return rel.split(path.sep).join('/');
}

/**
 * 在指定儲存庫目錄執行 Git 指令（失敗時拋出例外）。
 */
export function runGit(repoPath, args, options = {}) {
  const disableLocks = shouldDisableOptionalLocks(args, options);
  const fullArgs = buildGitArgs(repoPath, args, { ...options, noOptionalLocks: disableLocks });
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    ...(disableLocks ? { GIT_OPTIONAL_LOCKS: '0' } : {}),
    ...(options.env || {}),
  };
  return execFileSync('git', fullArgs, {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    windowsHide: true,
    env,
    timeout: options.timeout,
    input: options.input,
  });
}

/**
 * 在指定儲存庫目錄安全執行 Git 指令（失敗時回傳 null，不拋出例外）。
 */
export function safeGit(repoPath, args, options = {}) {
  try {
    return runGit(repoPath, args, options).trim();
  } catch {
    return null;
  }
}

/**
 * 在指定儲存庫目錄執行 GitHub CLI（gh）指令。
 */
export function runGh(repoPath, args, options = {}) {
  return execFileSync('gh', args, {
    cwd: repoPath,
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    windowsHide: true,
    env: { ...process.env, GH_PROMPT_DISABLED: '1', ...(options.env || {}) },
    timeout: options.timeout,
    input: options.input,
  });
}

/**
 * 解析儲存庫主要遠端名稱（優先 origin，否則取第一個已設定的遠端）。
 */
export function resolvePrimaryRemote(repoPath) {
  const remotesRaw = safeGit(repoPath, ['remote'], { noOptionalLocks: true });
  const remotes = remotesRaw ? remotesRaw.split('\n').filter(Boolean) : [];
  if (remotes.length === 0) return null;
  return remotes.includes('origin') ? 'origin' : remotes[0];
}

/**
 * 偵測儲存庫預設主分支名稱（優先本地 main/master，其次遠端 HEAD 與遠端 main/master）。
 */
export function detectDefaultBranch(repoPath) {
  if (safeGit(repoPath, ['show-ref', '--verify', '--quiet', 'refs/heads/main']) !== null) {
    return 'main';
  }
  if (safeGit(repoPath, ['show-ref', '--verify', '--quiet', 'refs/heads/master']) !== null) {
    return 'master';
  }
  const remote = resolvePrimaryRemote(repoPath);
  if (remote) {
    const remoteHead = safeGit(repoPath, ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`]);
    if (remoteHead && remoteHead.includes('/')) {
      return remoteHead.split('/').slice(1).join('/');
    }
    if (safeGit(repoPath, ['show-ref', '--verify', '--quiet', `refs/remotes/${remote}/main`]) !== null) {
      return 'main';
    }
    if (safeGit(repoPath, ['show-ref', '--verify', '--quiet', `refs/remotes/${remote}/master`]) !== null) {
      return 'master';
    }
  }
  return 'main';
}

/**
 * 判斷當前模組是否作為主程式直接執行。
 */
export function isDirectExecution(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}
