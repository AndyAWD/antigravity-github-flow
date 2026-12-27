import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  assertSafeRefName,
  detectDefaultBranch,
  resolvePrimaryRemote,
  runGit,
  safeGit,
  validateRelativeRepoFile,
  validateRepoPath,
} from './git-exec.mjs';

const UNMERGED_CODES = new Set(['UU', 'AA', 'UD', 'DU', 'DD', 'AU', 'UA']);

const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.tiff', '.psd',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm', '.class', '.jar', '.war',
  '.mp3', '.mp4', '.wav', '.ogg', '.flac', '.avi', '.mov', '.wmv', '.mkv', '.webm',
  '.iso', '.dmg', '.pkg', '.deb', '.rpm', '.apk', '.aab',
  '.ttf', '.otf', '.woff', '.woff2', '.eot',
  '.sqlite', '.db', '.pyc', '.pyo', '.pyd',
]);

function isBinaryFile(fullPath, ext) {
  if (BINARY_EXTENSIONS.has(ext)) return true;
  try {
    const fd = openSync(fullPath, 'r');
    const buf = Buffer.alloc(8000);
    const bytesRead = readSync(fd, buf, 0, 8000, 0);
    closeSync(fd);
    for (let i = 0; i < bytesRead; i++) {
      if (buf[i] === 0) return true;
    }
  } catch {
    // 無法讀取時不假定為二進位
  }
  return false;
}

function categorizeFile(filePath) {
  const base = path.basename(filePath).toLowerCase();
  const ext = path.extname(filePath).toLowerCase();

  if (
    base.includes('.test.') ||
    base.includes('.spec.') ||
    base.startsWith('test_') ||
    filePath.includes('/__tests__/') ||
    filePath.startsWith('test/') ||
    filePath.startsWith('tests/')
  ) {
    return { id: 'test', name: '測試檔案群組（Tests）' };
  }

  const configFiles = [
    'dockerfile', 'containerfile', 'makefile', 'procfile', 'gemfile', 'vagrantfile',
    'cmakelists.txt', '.gitignore', '.gitattributes', '.editorconfig', '.npmrc',
    '.nvmrc', '.yarnrc', '.prettierrc', '.prettierignore', '.eslintrc', '.eslintignore',
    '.babelrc', '.dockerignore',
  ];
  if (
    configFiles.includes(base) ||
    base.startsWith('.env') ||
    base.startsWith('.prettierrc') ||
    base.startsWith('.eslintrc') ||
    ['.json', '.yaml', '.yml', '.toml', '.ini', '.xml', '.env', '.conf', '.config'].includes(ext)
  ) {
    const buildFiles = [
      'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock',
      'cargo.toml', 'cargo.lock', 'go.mod', 'go.sum', 'pom.xml',
      'requirements.txt', 'gemfile.lock', 'composer.json',
    ];
    if (buildFiles.includes(base) || base.startsWith('build.gradle') || base.startsWith('settings.gradle')) {
      return { id: 'build', name: '建置與相依性群組（Build & Dependencies）' };
    }
    return { id: 'config', name: '設定與組態群組（Configuration）' };
  }

  const docFiles = ['license', 'licence', 'copying', 'readme', 'changelog', 'contributing', 'authors', 'notice'];
  if (docFiles.includes(base) || ['.md', '.txt', '.rst', '.adoc'].includes(ext)) {
    return { id: 'docs', name: '說明文件群組（Documentation）' };
  }

  if (
    ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.java', '.kt', '.kts',
      '.c', '.cpp', '.h', '.hpp', '.rs', '.rb', '.php', '.sh', '.bash', '.zsh',
      '.swift', '.scala', '.r', '.dart', '.lua', '.sql'].includes(ext)
  ) {
    return { id: 'source', name: '程式原始碼群組（Source Code）' };
  }

  if (['.css', '.scss', '.sass', '.less', '.html', '.htm', '.vue', '.svelte'].includes(ext)) {
    return { id: 'style', name: '樣式與標記群組（Styles & Markup）' };
  }

  if (
    ['.log', '.tmp', '.temp', '.bak', '.swp', '.swo', '.cache'].includes(ext) ||
    base.endsWith('~') ||
    base.startsWith('.#')
  ) {
    return { id: 'temp', name: '暫存與記錄檔群組（Logs & Temporary）' };
  }

  if (
    ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.webp', '.tiff', '.bmp',
      '.mp4', '.mp3', '.wav', '.ttf', '.otf', '.woff', '.woff2'].includes(ext)
  ) {
    return { id: 'assets', name: '靜態資源與多媒體群組（Assets & Media）' };
  }

  return { id: 'others', name: `其他檔案群組（${ext || base}）` };
}

function getUntrackedFileInfo(repoRoot, relPath) {
  const fullPath = path.resolve(repoRoot, relPath);
  const ext = path.extname(relPath).toLowerCase();
  let size = 0;
  let lines = 0;
  let preview = '';
  let isBinary = false;
  let isSymlink = false;

  try {
    if (existsSync(fullPath)) {
      const lstat = lstatSync(fullPath);
      isSymlink = lstat.isSymbolicLink();
      const stat = statSync(fullPath);
      size = stat.size;

      if (isSymlink) {
        preview = '(符號連結)';
      } else if (isBinaryFile(fullPath, ext)) {
        isBinary = true;
        preview = '(二進位檔案，無文字預覽)';
      } else if (size >= 1024 * 1024) {
        preview = '(檔案大於 1MB，略過內容預覽)';
      } else {
        const content = readFileSync(fullPath, 'utf8');
        const contentLines = content.split(/\r?\n/);
        lines = contentLines.length;
        const nonBlank = contentLines
          .map((l) => l.trim())
          .find((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('#') && !l.startsWith('/*'))
          || contentLines[0]?.trim()
          || '';
        preview = nonBlank.slice(0, 80);
      }
    } else {
      try {
        const lstat = lstatSync(fullPath);
        if (lstat.isSymbolicLink()) {
          isSymlink = true;
          size = lstat.size;
          preview = '(失效的符號連結)';
        }
      } catch {
        preview = '(檔案不存在或已被移除)';
      }
    }
  } catch {
    preview = '(無法讀取預覽)';
  }

  return { path: relPath, fullPath, size, lines, isBinary, isSymlink, preview };
}

function parsePorcelainConflicts(repoPath) {
  const raw = safeGit(repoPath, ['status', '--porcelain']);
  if (!raw) return [];
  const files = [];
  for (const line of raw.split('\n')) {
    if (line.length >= 4 && UNMERGED_CODES.has(line.slice(0, 2))) {
      files.push(line.slice(3).trim());
    }
  }
  return files;
}

function getTrackedDirtyLines(repoPath) {
  const raw = safeGit(repoPath, ['status', '--untracked-files=no', '--porcelain']);
  return raw ? raw.split('\n').filter(Boolean) : [];
}

function getAheadBehind(repoPath, upstream) {
  if (!upstream) return { ahead: 0, behind: 0 };
  const counts = safeGit(repoPath, ['rev-list', '--left-right', '--count', `HEAD...${upstream}`]);
  if (!counts) return { ahead: 0, behind: 0 };
  const parts = counts.split(/\s+/).map(Number);
  return { ahead: parts[0] || 0, behind: parts[1] || 0 };
}

function normalizeCommitMessage(repoPath, rawMsg) {
  let msg = rawMsg;
  if (/\\r\\n|\\n/.test(msg)) {
    msg = msg.replace(/\\r\\n/g, '\r\n').replace(/\\n/g, '\n');
  }

  const fallbackSignature = 'Generated-by: Google Antigravity';
  const cleaned = msg
    .replace(/^[ \t]*Co-authored-by:\s*Google Antigravity[^\r\n]*(\r?\n)?/gmi, '')
    .trimEnd();

  let parsedTrailers = '';
  try {
    parsedTrailers = runGit(repoPath, ['interpret-trailers', '--parse', '--no-divider'], { input: cleaned });
  } catch {
    parsedTrailers = '';
  }

  const hasGeneratedByTrailer = /^[ \t]*Generated-by:\s*\S+/mi.test(parsedTrailers);
  if (hasGeneratedByTrailer) {
    try {
      return runGit(repoPath, ['interpret-trailers', '--no-divider', '--trim-empty'], { input: cleaned }).trim();
    } catch {
      return cleaned;
    }
  }

  const endMatch = cleaned.match(/(?:^|\r?\n)[ \t]*(Generated-by:[^\r\n]*)$/i);
  let trailerToInject = fallbackSignature;
  let baseMsg = cleaned;

  if (endMatch) {
    const value = endMatch[1].replace(/^[ \t]*Generated-by:\s*/i, '').trim();
    trailerToInject = value ? endMatch[1].trim() : fallbackSignature;
    baseMsg = cleaned.slice(0, endMatch.index).trimEnd();
  }

  try {
    return runGit(
      repoPath,
      ['interpret-trailers', '--no-divider', '--trim-empty', '--trailer', trailerToInject],
      { input: baseMsg },
    ).trim();
  } catch {
    return baseMsg ? `${baseMsg}\n\n${trailerToInject}` : trailerToInject;
  }
}

function hasOwnBranchCommitsInReflog(reflogLines, defaultBranch, primaryRemote) {
  if (!Array.isArray(reflogLines) || reflogLines.length === 0) return false;
  const activeEntries = [];
  for (const line of reflogLines) {
    if (/^(?:branch:\s*Created\b|reset:\s*moving to\b)/i.test(line)) {
      break;
    }
    activeEntries.push(line);
  }
  if (activeEntries.length === 0) return false;
  const escapedDefault = defaultBranch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedRemote = primaryRemote ? primaryRemote.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '';
  const remotePrefix = escapedRemote ? `(?:${escapedRemote}/|origin/)?` : '(?:origin/)?';
  const syncDefaultPattern = new RegExp(
    `^(?:merge|pull)\\s+(?:refs/(?:heads|remotes)/)?${remotePrefix}${escapedDefault}\\b.*Fast-forward`,
    'i',
  );
  return activeEntries.some((line) => {
    if (syncDefaultPattern.test(line)) return false;
    if (/^pull\b.*Fast-forward$/i.test(line)) return false;
    return /^(?:commit(?:\s|\(|:)|cherry-pick\b|merge\b|rebase\b)/i.test(line);
  });
}

function handleGitRepoStatus({ repoPath }) {
  const cwd = validateRepoPath(repoPath);
  const isRepo = safeGit(cwd, ['rev-parse', '--is-inside-work-tree']) === 'true';
  if (!isRepo) {
    return {
      isRepo: false,
      repoPath: cwd,
      hasHeadCommit: false,
      hasDefaultBranch: false,
      hasLocalDefaultBranch: false,
      hasRemoteDefaultBranch: false,
      isDetachedHead: false,
      hasConflict: false,
      hasUnresolvedConflicts: false,
      inProgressOperation: null,
      conflictTypes: [],
      conflictFiles: [],
      remotes: [],
      primaryRemote: null,
      originUrl: null,
      hasTrackedChanges: false,
      hasUntrackedFiles: false,
      untrackedCount: 0,
      untrackedFiles: [],
    };
  }

  const repoRoot = safeGit(cwd, ['rev-parse', '--show-toplevel']) || cwd;
  const rawGitDir = safeGit(repoRoot, ['rev-parse', '--git-dir']) || '.git';
  const gitDir = path.isAbsolute(rawGitDir) ? rawGitDir : path.resolve(repoRoot, rawGitDir);

  const conflictTypes = [];
  if (existsSync(path.join(gitDir, 'MERGE_HEAD'))) conflictTypes.push('merge');
  if (existsSync(path.join(gitDir, 'rebase-merge')) || existsSync(path.join(gitDir, 'rebase-apply'))) {
    conflictTypes.push('rebase');
  }
  if (existsSync(path.join(gitDir, 'CHERRY_PICK_HEAD'))) conflictTypes.push('cherry-pick');
  if (existsSync(path.join(gitDir, 'REVERT_HEAD'))) conflictTypes.push('revert');
  const conflictFiles = parsePorcelainConflicts(repoRoot);
  const hasUnresolvedConflicts = conflictFiles.length > 0;
  const inProgressOperation = conflictTypes[0] || null;
  const hasConflict = conflictTypes.length > 0 || hasUnresolvedConflicts;

  const currentBranch = safeGit(repoRoot, ['symbolic-ref', '--short', 'HEAD']);
  const hasHeadCommit = safeGit(repoRoot, ['rev-parse', '--verify', 'HEAD']) !== null;
  const headSha = hasHeadCommit ? safeGit(repoRoot, ['rev-parse', 'HEAD']) : null;
  const isDetachedHead = Boolean(hasHeadCommit && !currentBranch);
  const defaultBranch = detectDefaultBranch(repoRoot);

  const remotesRaw = safeGit(repoRoot, ['remote'], { noOptionalLocks: true });
  const remotes = remotesRaw ? remotesRaw.split('\n').filter(Boolean) : [];
  const primaryRemote = remotes.includes('origin') ? 'origin' : (remotes[0] || null);
  const originUrl = remotes.includes('origin') ? safeGit(repoRoot, ['remote', 'get-url', 'origin'], { noOptionalLocks: true }) : null;

  const hasLocalDefaultBranch = safeGit(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${defaultBranch}`]) !== null;
  const hasRemoteDefaultBranch = Boolean(
    primaryRemote &&
      safeGit(repoRoot, ['show-ref', '--verify', '--quiet', `refs/remotes/${primaryRemote}/${defaultBranch}`]) !== null,
  );
  const hasDefaultBranch = hasLocalDefaultBranch || hasRemoteDefaultBranch;

  const trackedStatusLines = getTrackedDirtyLines(repoRoot);
  const hasTrackedChanges = trackedStatusLines.length > 0;

  let untrackedRaw = '';
  try {
    untrackedRaw = runGit(repoRoot, ['ls-files', '-z', '--others', '--exclude-standard']);
  } catch {
    untrackedRaw = '';
  }
  const untrackedFiles = untrackedRaw.split('\0').map((f) => f.trim()).filter(Boolean);

  const upstream = currentBranch ? safeGit(repoRoot, ['rev-parse', '--abbrev-ref', '@{u}']) : null;
  const { ahead, behind } = hasHeadCommit ? getAheadBehind(repoRoot, upstream) : { ahead: 0, behind: 0 };

  const remoteDefaultRef = hasRemoteDefaultBranch
    ? `${primaryRemote}/${defaultBranch}`
    : hasLocalDefaultBranch
    ? defaultBranch
    : null;

  let aheadOfDefault = 0;
  let behindDefault = 0;
  let conflictsWithDefault = false;
  let isMergedIntoDefault = false;
  let mergeDetectionMethod = null;
  let cachedMergeTreeOut = undefined;

  if (hasHeadCommit && remoteDefaultRef && currentBranch && currentBranch !== defaultBranch && currentBranch !== 'master') {
    const relDefault = getAheadBehind(repoRoot, remoteDefaultRef);
    aheadOfDefault = relDefault.ahead;
    behindDefault = relDefault.behind;

    if (aheadOfDefault > 0 && behindDefault > 0) {
      try {
        cachedMergeTreeOut = runGit(repoRoot, ['merge-tree', '--write-tree', remoteDefaultRef, 'HEAD']).trim();
      } catch (err) {
        cachedMergeTreeOut = null;
        if (err && err.status === 1) {
          conflictsWithDefault = true;
        }
      }
    }

    const defaultSha = safeGit(repoRoot, ['rev-parse', remoteDefaultRef]);
    if (defaultSha && headSha && safeGit(repoRoot, ['merge-base', '--is-ancestor', 'HEAD', remoteDefaultRef]) !== null) {
      const hasParent = safeGit(repoRoot, ['rev-parse', '--verify', `${headSha}^`]) !== null;
      const fpRange = hasParent ? `${headSha}^..${remoteDefaultRef}` : remoteDefaultRef;
      const fpList = (safeGit(repoRoot, ['rev-list', '--first-parent', fpRange]) || '').split('\n').filter(Boolean);
      const isOnFirstParent = fpList.includes(headSha);
      const reflogLines = (safeGit(repoRoot, ['reflog', 'show', '--format=%gs', `refs/heads/${currentBranch}`]) || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

      if (!isOnFirstParent) {
        if (!(reflogLines.length > 0 && /^(?:branch:\s*Created\b|reset:\s*moving to\b)/i.test(reflogLines[0]))) {
          isMergedIntoDefault = true;
          mergeDetectionMethod = 'ancestor';
        }
      } else if (hasOwnBranchCommitsInReflog(reflogLines, defaultBranch, primaryRemote)) {
        isMergedIntoDefault = true;
        mergeDetectionMethod = 'ancestor';
      }
    } else if (!conflictsWithDefault) {
      const mergeBase = safeGit(repoRoot, ['merge-base', remoteDefaultRef, 'HEAD']);
      if (mergeBase && headSha && defaultSha && mergeBase !== headSha && mergeBase !== defaultSha) {
        const baseTree = safeGit(repoRoot, ['rev-parse', `${mergeBase}^{tree}`]);
        const headTree = safeGit(repoRoot, ['rev-parse', 'HEAD^{tree}']);
        if (baseTree && headTree && baseTree !== headTree) {
          const defaultTree = safeGit(repoRoot, ['rev-parse', `${remoteDefaultRef}^{tree}`]);
          const mergeTreeOut =
            cachedMergeTreeOut !== undefined
              ? cachedMergeTreeOut
              : safeGit(repoRoot, ['merge-tree', '--write-tree', remoteDefaultRef, 'HEAD']);
          if (defaultTree && mergeTreeOut && mergeTreeOut.split('\n')[0].trim() === defaultTree) {
            isMergedIntoDefault = true;
            mergeDetectionMethod = 'squash-tree';
          }
        }
      }
    }
  }

  const latestTag = hasHeadCommit ? safeGit(repoRoot, ['describe', '--tags', '--abbrev=0']) : null;
  const headExactTag = hasHeadCommit ? safeGit(repoRoot, ['describe', '--tags', '--exact-match', 'HEAD']) : null;
  const headIsTagged = Boolean(headExactTag);
  const previousTag = headIsTagged
    ? safeGit(repoRoot, ['describe', '--tags', '--abbrev=0', 'HEAD^'])
    : latestTag;

  let untaggedCommits = [];
  let untaggedMergeCommits = [];
  if (hasHeadCommit) {
    const range = latestTag ? `${latestTag}..HEAD` : 'HEAD';
    const logOut = safeGit(repoRoot, ['log', range, '--oneline']);
    untaggedCommits = logOut ? logOut.split('\n').filter(Boolean) : [];
    const mergeOut = safeGit(repoRoot, ['log', range, '--merges', '--oneline']);
    untaggedMergeCommits = mergeOut ? mergeOut.split('\n').filter(Boolean) : [];
  }

  return {
    isRepo: true,
    repoPath: repoRoot,
    defaultBranch,
    hasDefaultBranch,
    hasLocalDefaultBranch,
    hasRemoteDefaultBranch,
    currentBranch,
    headSha,
    isDetachedHead,
    hasHeadCommit,
    hasConflict,
    hasUnresolvedConflicts,
    inProgressOperation,
    conflictTypes,
    conflictFiles,
    remotes,
    primaryRemote,
    originUrl,
    upstream,
    ahead,
    behind,
    aheadOfDefault,
    behindDefault,
    conflictsWithDefault,
    hasTrackedChanges,
    trackedStatusLines,
    hasUntrackedFiles: untrackedFiles.length > 0,
    untrackedCount: untrackedFiles.length,
    untrackedFiles,
    isMergedIntoDefault,
    mergeDetectionMethod,
    latestTag,
    headIsTagged,
    headExactTag,
    previousTag,
    untaggedCommits,
    untaggedMergeCommits,
  };
}

function handleGitFetch({ repoPath }) {
  const cwd = validateRepoPath(repoPath);
  if (safeGit(cwd, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    return { success: false, error: 'not_a_repo', message: '目前目錄不是 Git 儲存庫。' };
  }

  const remotesRaw = safeGit(cwd, ['remote'], { noOptionalLocks: true });
  const remotes = remotesRaw ? remotesRaw.split('\n').filter(Boolean) : [];
  if (remotes.length === 0) {
    return {
      success: true,
      warning: 'no_remote',
      message: '尚未設定任何遠端儲存庫（remote），無需執行 fetch。',
    };
  }

  let fetchError = null;
  try {
    runGit(cwd, ['fetch', '--all', '--prune', '--tags'], { timeout: 15000 });
  } catch (e) {
    fetchError = (e.stdout || e.stderr || e.message || '').trim();
  }

  const currentBranch = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']) || null;
  const worktreesRaw = safeGit(cwd, ['worktree', 'list', '--porcelain'], { noOptionalLocks: true });
  const checkedOutBranches = new Set();
  if (worktreesRaw) {
    for (const line of worktreesRaw.split('\n')) {
      if (line.startsWith('branch refs/heads/')) {
        checkedOutBranches.add(line.replace('branch refs/heads/', ''));
      }
    }
  }
  if (currentBranch) checkedOutBranches.add(currentBranch);

  const branchRefsRaw = safeGit(cwd, ['for-each-ref', '--format=%(refname:short)|%(upstream:short)', 'refs/heads']);
  const branchLines = branchRefsRaw ? branchRefsRaw.split('\n').filter(Boolean) : [];
  const branchResults = [];

  for (const line of branchLines) {
    const [branch, upstream] = line.split('|');

    if (branch === currentBranch) {
      branchResults.push({
        branch,
        isCurrent: true,
        status: 'skipped_current',
        message: '目前所在分支（依規範由 pull 負責更新工作區，fetch 階段安全跳過）',
      });
      continue;
    }

    if (checkedOutBranches.has(branch)) {
      branchResults.push({
        branch,
        isCurrent: false,
        status: 'checked_out_in_worktree',
        message: '該分支已在其他工作樹中簽出，略過（不行的話就算了）',
      });
      continue;
    }

    let targetUpstream = upstream;
    if (!targetUpstream) {
      for (const r of remotes) {
        if (safeGit(cwd, ['rev-parse', '--verify', `${r}/${branch}`])) {
          targetUpstream = `${r}/${branch}`;
          break;
        }
      }
    }

    if (!targetUpstream) {
      branchResults.push({
        branch,
        isCurrent: false,
        status: 'no_remote_tracking',
        message: '無對應的遠端追蹤分支，保持原狀（不行的話就算了）',
      });
      continue;
    }

    const localSha = safeGit(cwd, ['rev-parse', `refs/heads/${branch}`]);
    const upstreamSha = safeGit(cwd, ['rev-parse', targetUpstream]);

    if (!upstreamSha) {
      branchResults.push({
        branch,
        isCurrent: false,
        status: 'upstream_not_found',
        message: '遠端分支參照不存在，略過（不行的話就算了）',
      });
      continue;
    }

    if (localSha === upstreamSha) {
      branchResults.push({
        branch,
        isCurrent: false,
        status: 'up_to_date',
        message: '已是最新狀態',
      });
      continue;
    }

    const isAncestor = safeGit(cwd, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, targetUpstream]) !== null;
    if (!isAncestor) {
      branchResults.push({
        branch,
        isCurrent: false,
        status: 'diverged_or_ahead',
        message: '本地有未推播提交或分叉，無法快轉，安全略過（不行的話就算了）',
      });
      continue;
    }

    let updateSuccess = false;
    let updateError = null;
    try {
      runGit(cwd, ['fetch', '.', `${targetUpstream}:${branch}`]);
      updateSuccess = true;
    } catch (e1) {
      try {
        runGit(cwd, ['update-ref', `refs/heads/${branch}`, upstreamSha, localSha]);
        updateSuccess = true;
      } catch (e2) {
        updateError = e2.message || e1.message;
      }
    }

    branchResults.push(
      updateSuccess
        ? {
            branch,
            isCurrent: false,
            status: 'updated',
            message: `已順利快轉更新至最新遠端節點 (${upstreamSha.slice(0, 7)})`,
          }
        : {
            branch,
            isCurrent: false,
            status: 'failed',
            message: `快轉更新失敗，略過（不行的話就算了）：${updateError}`,
          },
    );
  }

  let currentBranchStatus = null;
  if (currentBranch) {
    const curUpstream = safeGit(cwd, ['rev-parse', '--abbrev-ref', '@{u}']);
    if (curUpstream) {
      const { ahead, behind } = getAheadBehind(cwd, curUpstream);
      currentBranchStatus = {
        branch: currentBranch,
        upstream: curUpstream,
        ahead,
        behind,
        message:
          behind > 0
            ? `目前分支落後遠端 ${behind} 個提交，建議執行 pull 進行整合更新。`
            : ahead > 0
            ? `目前分支超前遠端 ${ahead} 個提交。`
            : '目前分支已是最新狀態。',
      };
    } else {
      currentBranchStatus = {
        branch: currentBranch,
        upstream: null,
        message: '目前分支尚未設定遠端追蹤。',
      };
    }
  }

  return { success: true, fetchError, remotes, currentBranch, currentBranchStatus, branchResults };
}

function handleGitPullStatus({ repoPath }) {
  const cwd = validateRepoPath(repoPath);
  if (safeGit(cwd, ['rev-parse', '--is-inside-work-tree']) !== 'true') {
    return { status: 'NOT_A_REPO', message: '目前目錄不是 Git 儲存庫。' };
  }

  const remotesRaw = safeGit(cwd, ['remote'], { noOptionalLocks: true });
  const remotes = remotesRaw ? remotesRaw.split('\n').filter(Boolean) : [];
  if (remotes.length === 0) {
    return { status: 'NO_REMOTE', message: '尚未設定任何遠端儲存庫（remote）。' };
  }

  const currentBranch = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
  if (!currentBranch) {
    const headCommit = safeGit(cwd, ['rev-parse', '--short', 'HEAD']) || '未知';
    return {
      status: 'DETACHED_HEAD',
      headCommit,
      message: `目前處於分離 HEAD 狀態（位於提交 ${headCommit}），未綁定任何分支。`,
    };
  }

  const dirtyFiles = getTrackedDirtyLines(cwd);
  const isDirty = dirtyFiles.length > 0;
  const upstream = safeGit(cwd, ['rev-parse', '--abbrev-ref', '@{u}']);

  if (!upstream) {
    let remoteMatching = null;
    for (const r of remotes) {
      if (safeGit(cwd, ['rev-parse', '--verify', `${r}/${currentBranch}`])) {
        remoteMatching = `${r}/${currentBranch}`;
        break;
      }
    }
    return {
      status: remoteMatching ? 'NO_UPSTREAM_REMOTE_EXISTS' : 'NO_UPSTREAM_REMOTE_MISSING',
      currentBranch,
      remoteMatching,
      isDirty,
      dirtyFiles,
      message: remoteMatching
        ? `目前分支 ${currentBranch} 尚未設定追蹤，但遠端已存在同名分支 ${remoteMatching}。`
        : `目前分支 ${currentBranch} 尚未設定追蹤，且遠端亦無同名分支。`,
    };
  }

  const { ahead, behind } = getAheadBehind(cwd, upstream);
  let status = 'CLEAN_UP_TO_DATE';
  let message = '目前分支已是最新狀態，無需拉取。';

  if (isDirty) {
    status = 'DIRTY_WORKTREE';
    message = `工作區有 ${dirtyFiles.length} 個未提交變更，無法直接執行安全拉取。`;
  } else if (ahead > 0 && behind > 0) {
    status = 'DIVERGED';
    message = `目前分支與遠端已雙向分叉（本地領先 ${ahead} 個，落後 ${behind} 個提交）。`;
  } else if (ahead > 0 && behind === 0) {
    status = 'AHEAD_ONLY';
    message = `目前分支領先遠端 ${ahead} 個提交，無遠端新進度需要拉取。`;
  } else if (ahead === 0 && behind > 0) {
    status = 'BEHIND_CAN_FAST_FORWARD';
    message = `目前分支落後遠端 ${behind} 個提交，可進行快轉（Fast-Forward）拉取。`;
  }

  return { status, currentBranch, upstream, ahead, behind, isDirty, dirtyFiles, message };
}

function handleGitInspectUntracked({ repoPath }) {
  const cwd = validateRepoPath(repoPath);
  const repoRoot = safeGit(cwd, ['rev-parse', '--show-toplevel']) || cwd;

  let rawOutput = '';
  try {
    rawOutput = runGit(repoRoot, ['ls-files', '-z', '--others', '--exclude-standard']);
  } catch {
    rawOutput = '';
  }

  const files = rawOutput.split('\0').map((f) => f.trim()).filter(Boolean);
  if (files.length === 0) {
    return { repoRoot, total: 0, groups: [] };
  }

  const groupMap = new Map();
  for (const file of files) {
    const cat = categorizeFile(file);
    if (!groupMap.has(cat.id)) {
      groupMap.set(cat.id, { id: cat.id, name: cat.name, files: [] });
    }
    groupMap.get(cat.id).files.push(getUntrackedFileInfo(repoRoot, file));
  }

  return { repoRoot, total: files.length, groups: Array.from(groupMap.values()) };
}

function handleGitAnalyzeChanges({ repoPath, fetchFirst = false, includeUnstaged = true, maxDiffChars = 40000 }) {
  const cwd = validateRepoPath(repoPath);
  const repoRoot = safeGit(cwd, ['rev-parse', '--show-toplevel']) || cwd;

  if (fetchFirst) {
    const remotes = safeGit(repoRoot, ['remote'], { noOptionalLocks: true });
    if (remotes) {
      safeGit(repoRoot, ['fetch', '--all', '--prune', '--tags', '--quiet'], { timeout: 10000 });
    }
  }

  const limit = Number.isFinite(maxDiffChars) && maxDiffChars > 0 ? maxDiffChars : 40000;
  const clip = (txt) => {
    const val = txt || '';
    return val.length > limit ? `${val.slice(0, limit)}\n... [truncated ${val.length - limit} chars]` : val;
  };

  return {
    repoRoot,
    currentBranch: safeGit(repoRoot, ['symbolic-ref', '--short', 'HEAD']),
    statusShort: safeGit(repoRoot, ['status', '--short', '--branch']) || '',
    untrackedFiles: (safeGit(repoRoot, ['ls-files', '--others', '--exclude-standard']) || '')
      .split('\n')
      .filter(Boolean),
    stagedStat: safeGit(repoRoot, ['diff', '--cached', '--stat']) || '',
    stagedDiff: clip(safeGit(repoRoot, ['diff', '--cached'])),
    unstagedStat: includeUnstaged ? safeGit(repoRoot, ['diff-files', '--stat']) || '' : '',
    unstagedDiff: includeUnstaged ? clip(safeGit(repoRoot, ['diff-files', '-p'])) : '',
    recentCommits: (safeGit(repoRoot, ['log', '--oneline', '-10']) || '').split('\n').filter(Boolean),
    branches: (safeGit(repoRoot, ['branch', '-vv'], { noOptionalLocks: true }) || '').split('\n').filter(Boolean),
  };
}

function handleGitBranchGuard({ repoPath, kind, name }) {
  const cwd = validateRepoPath(repoPath);
  if (typeof kind !== 'string' || !kind.trim()) {
    throw new Error('kind is required (e.g., "feature", "fix", "direct", "main").');
  }
  const cleanKind = assertSafeRefName(kind, 'kind');
  const allowDirect = cleanKind === 'direct' || cleanKind === 'main';
  if (!allowDirect && (!name || !String(name).trim())) {
    throw new Error('name is required when kind is not "direct" or "main".');
  }

  const cur = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']) || 'HEAD';
  const curLower = cur.toLowerCase();

  const branchExists = (b) => safeGit(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${b}`]) !== null;
  const checkoutOrCreate = (b) => {
    if (branchExists(b)) {
      runGit(cwd, ['checkout', b]);
      return { action: 'switched_existing', previousBranch: cur, currentBranch: b, message: `分支 ${b} 已存在，已切換至該分支。` };
    }
    runGit(cwd, ['checkout', '-b', b]);
    return { action: 'created_and_switched', previousBranch: cur, currentBranch: b, message: `已從 ${cur} 建立並切換至分支 ${b}。` };
  };

  if (curLower === 'main' || curLower === 'master') {
    if (allowDirect) {
      return { action: 'stay_on_main', previousBranch: cur, currentBranch: cur, message: `已確認直接在 ${cur} 主分支上進行提交。` };
    }
    const cleanName = assertSafeRefName(String(name), 'name');
    const branchName = cleanName.includes('/') ? cleanName : `${cleanKind}/${cleanName}`;
    return checkoutOrCreate(branchName);
  }

  if (cur === 'HEAD') {
    const cleanName = name ? assertSafeRefName(String(name), 'name') : `work-${Date.now()}`;
    const branchName = cleanName.includes('/') ? cleanName : `${cleanKind}/${cleanName}`;
    return checkoutOrCreate(branchName);
  }

  return { action: 'already_on_work_branch', previousBranch: cur, currentBranch: cur, message: `已在分支 ${cur}，直接使用該分支提交。` };
}

function handleGitCommit({ repoPath, message, files }) {
  const cwd = validateRepoPath(repoPath);
  const repoRoot = safeGit(cwd, ['rev-parse', '--show-toplevel']) || cwd;

  if (typeof message !== 'string' || !message.trim()) {
    throw new Error('message is required and must be a non-empty string.');
  }

  const fullMsg = normalizeCommitMessage(repoRoot, message);
  const hasHead = safeGit(repoRoot, ['rev-parse', '--verify', 'HEAD']) !== null;

  let filesCommitted = [];
  let stdout = '';

  if (Array.isArray(files) && files.length > 0) {
    const normalizedFiles = files.map((f) => validateRelativeRepoFile(repoRoot, f));
    filesCommitted = normalizedFiles;

    if (hasHead) {
      let untrackedOut = '';
      try {
        untrackedOut = runGit(repoRoot, ['ls-files', '-z', '--others', '--exclude-standard', '--', ...normalizedFiles]);
      } catch {
        untrackedOut = '';
      }
      const untrackedSet = untrackedOut.split('\0').map((f) => f.trim()).filter(Boolean);
      if (untrackedSet.length > 0) {
        runGit(repoRoot, ['add', '-N', '--', ...untrackedSet]);
      }
      stdout = runGit(repoRoot, ['commit', '--only', '-m', fullMsg, '--', ...normalizedFiles]).trim();
    } else {
      runGit(repoRoot, ['add', '--', ...normalizedFiles]);
      stdout = runGit(repoRoot, ['commit', '-m', fullMsg]).trim();
    }
  } else {
    stdout = runGit(repoRoot, ['commit', '-m', fullMsg]).trim();
  }

  return {
    success: true,
    branch: safeGit(repoRoot, ['symbolic-ref', '--short', 'HEAD']) || 'HEAD',
    commitHash: safeGit(repoRoot, ['rev-parse', '--short', 'HEAD']),
    message: fullMsg,
    filesCommitted,
    stdout,
  };
}

function handleGitPush({ repoPath, remote = 'origin', setUpstream = true, followTags = true, deleteRemoteBranch }) {
  const cwd = validateRepoPath(repoPath);
  const cleanRemote = assertSafeRefName(remote, 'remote');

  const remotesRaw = safeGit(cwd, ['remote'], { noOptionalLocks: true });
  const remotes = remotesRaw ? remotesRaw.split('\n').filter(Boolean) : [];
  if (remotes.length === 0) {
    return { success: false, code: 'NO_REMOTE', message: '目前專案為純本地儲存庫，尚未設定遠端儲存庫。' };
  }
  if (!remotes.includes(cleanRemote)) {
    return { success: false, code: 'REMOTE_NOT_FOUND', message: `找不到遠端儲存庫 ${cleanRemote}。` };
  }

  if (deleteRemoteBranch) {
    const branch = assertSafeRefName(deleteRemoteBranch, 'deleteRemoteBranch');
    if (branch === 'main' || branch === 'master') {
      throw new Error(`Refusing to delete protected remote branch: ${branch}`);
    }
    const out = runGit(cwd, ['push', cleanRemote, '--delete', branch]).trim();
    return { success: true, action: 'deleted_remote_branch', remote: cleanRemote, branch, stdout: out };
  }

  const currentBranch = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
  if (!currentBranch) {
    return { success: false, code: 'DETACHED_HEAD', message: '目前處於分離 HEAD 狀態，無法直接推播。' };
  }

  const upstream = safeGit(cwd, ['rev-parse', '--abbrev-ref', '@{u}']);
  if (upstream) {
    const { behind } = getAheadBehind(cwd, upstream);
    if (behind > 0) {
      return {
        success: false,
        code: 'BEHIND_REMOTE',
        behind,
        upstream,
        message: `遠端已有 ${behind} 個新提交，請先執行 pull 同步更新後再推播。`,
      };
    }
  }

  const dirtyFiles = getTrackedDirtyLines(cwd);
  const args = ['push'];
  if (setUpstream) args.push('-u');
  args.push(cleanRemote, 'HEAD');
  if (followTags) args.push('--follow-tags');

  const stdout = runGit(cwd, args, { timeout: 30000 }).trim();
  return {
    success: true,
    action: 'pushed',
    remote: cleanRemote,
    branch: currentBranch,
    warning: dirtyFiles.length > 0 ? `工作區尚有 ${dirtyFiles.length} 個未提交已追蹤變更，僅推送已提交之 Commit。` : null,
    stdout,
  };
}

function handleGitPull({ repoPath, mode = 'ff-only', remote = 'origin', branch }) {
  const cwd = validateRepoPath(repoPath);
  const cleanRemote = assertSafeRefName(remote, 'remote');

  if (mode === 'abort') {
    const rawGitDir = safeGit(cwd, ['rev-parse', '--git-dir']) || '.git';
    const gitDir = path.isAbsolute(rawGitDir) ? rawGitDir : path.resolve(cwd, rawGitDir);
    if (existsSync(path.join(gitDir, 'rebase-merge')) || existsSync(path.join(gitDir, 'rebase-apply'))) {
      runGit(cwd, ['rebase', '--abort']);
      return { success: true, action: 'rebase_aborted', message: '已中止變基並還原工作區。' };
    }
    if (existsSync(path.join(gitDir, 'MERGE_HEAD'))) {
      runGit(cwd, ['merge', '--abort']);
      return { success: true, action: 'merge_aborted', message: '已中止合併並還原工作區。' };
    }
    if (existsSync(path.join(gitDir, 'CHERRY_PICK_HEAD'))) {
      runGit(cwd, ['cherry-pick', '--abort']);
      return { success: true, action: 'cherry_pick_aborted', message: '已中止揀選並還原工作區。' };
    }
    if (existsSync(path.join(gitDir, 'REVERT_HEAD'))) {
      runGit(cwd, ['revert', '--abort']);
      return { success: true, action: 'revert_aborted', message: '已中止還原提交並還原工作區。' };
    }
    return { success: true, action: 'nothing_to_abort', message: '目前沒有進行中的合併、變基、揀選或還原作業。' };
  }

  try {
    if (mode === 'ff-only') {
      const stdout = runGit(cwd, ['pull', '--ff-only'], { timeout: 30000 }).trim();
      return { success: true, mode, stdout };
    }
    if (mode === 'rebase') {
      const stdout = runGit(cwd, ['pull', '--rebase'], { timeout: 30000 }).trim();
      return { success: true, mode, stdout };
    }
    if (mode === 'no-rebase') {
      const stdout = runGit(cwd, ['pull', '--no-rebase'], { timeout: 30000 }).trim();
      return { success: true, mode, stdout };
    }
    if (mode === 'stash-and-pull') {
      runGit(cwd, ['stash', 'push', '-m', 'pull-backup']);
      const pullOut = runGit(cwd, ['pull', '--ff-only'], { timeout: 30000 }).trim();
      const popOut = runGit(cwd, ['stash', 'pop']).trim();
      return { success: true, mode, pullOut, popOut };
    }
    if (mode === 'set-upstream-and-pull') {
      const cur = branch ? assertSafeRefName(branch, 'branch') : safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
      if (!cur) throw new Error('Cannot set upstream on detached HEAD.');
      runGit(cwd, ['branch', `--set-upstream-to=${cleanRemote}/${cur}`]);
      const stdout = runGit(cwd, ['pull', '--ff-only'], { timeout: 30000 }).trim();
      return { success: true, mode, upstream: `${cleanRemote}/${cur}`, stdout };
    }
    if (mode === 'pull-main') {
      const def = branch ? assertSafeRefName(branch, 'branch') : detectDefaultBranch(cwd);
      const stdout = runGit(cwd, ['pull', cleanRemote, def], { timeout: 30000 }).trim();
      return { success: true, mode, stdout };
    }
    throw new Error(`Unsupported pull mode: ${mode}`);
  } catch (err) {
    const conflictFiles = parsePorcelainConflicts(cwd);
    if (conflictFiles.length > 0) {
      return {
        success: false,
        code: 'CONFLICT',
        conflictFiles,
        message: `拉取過程發生衝突（共 ${conflictFiles.length} 個檔案）。`,
        detail: (err.stderr || err.stdout || err.message || '').trim(),
      };
    }
    return {
      success: false,
      code: 'PULL_FAILED',
      message: (err.stderr || err.stdout || err.message || 'Pull failed').trim(),
    };
  }
}

function handleGitMerge({ repoPath, action, sourceBranch, targetBranch, forceDelete = false }) {
  const cwd = validateRepoPath(repoPath);

  if (action === 'checkout') {
    const target = assertSafeRefName(targetBranch || detectDefaultBranch(cwd), 'targetBranch');
    const hasLocal = safeGit(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${target}`]) !== null;
    const primaryRemote = resolvePrimaryRemote(cwd);
    if (!hasLocal && primaryRemote && safeGit(cwd, ['show-ref', '--verify', '--quiet', `refs/remotes/${primaryRemote}/${target}`]) !== null) {
      runGit(cwd, ['checkout', '--track', `${primaryRemote}/${target}`]);
    } else {
      runGit(cwd, ['checkout', target]);
    }
    return { success: true, action, currentBranch: target };
  }

  if (action === 'delete-local-branch') {
    const src = assertSafeRefName(sourceBranch, 'sourceBranch');
    if (src === 'main' || src === 'master') {
      throw new Error(`Refusing to delete protected branch: ${src}`);
    }
    const cur = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
    if (cur === src) {
      throw new Error(`Cannot delete currently checked-out branch: ${src}`);
    }
    const stdout = runGit(cwd, ['branch', forceDelete ? '-D' : '-d', src]).trim();
    return { success: true, action, deletedBranch: src, stdout };
  }

  if (action === 'merge-to-default') {
    const dirtyFiles = getTrackedDirtyLines(cwd);
    if (dirtyFiles.length > 0) {
      return {
        success: false,
        code: 'DIRTY_WORKTREE',
        dirtyFiles,
        message: '偵測到工作區有已追蹤檔案之未提交變更，合併前請先提交。',
      };
    }

    const cur = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
    const src = sourceBranch ? assertSafeRefName(sourceBranch, 'sourceBranch') : cur;
    const dst = targetBranch ? assertSafeRefName(targetBranch, 'targetBranch') : detectDefaultBranch(cwd);

    if (!src || src === dst || src === 'master') {
      return { success: false, code: 'INVALID_SOURCE_BRANCH', message: `來源分支無效：${src || '(HEAD)'}` };
    }

    runGit(cwd, ['checkout', dst]);
    const dstUpstream = safeGit(cwd, ['rev-parse', '--abbrev-ref', '@{u}']);
    if (dstUpstream) {
      runGit(cwd, ['pull', '--ff-only'], { timeout: 30000 });
    }

    try {
      const stdout = runGit(cwd, ['merge', '--no-ff', src]).trim();
      return { success: true, action, sourceBranch: src, targetBranch: dst, stdout };
    } catch (err) {
      const conflictFiles = parsePorcelainConflicts(cwd);
      if (conflictFiles.length > 0) {
        return {
          success: false,
          code: 'MERGE_CONFLICT',
          sourceBranch: src,
          targetBranch: dst,
          conflictFiles,
          message: `合併 ${src} 至 ${dst} 發生衝突（共 ${conflictFiles.length} 個檔案）。`,
        };
      }
      throw err;
    }
  }

  throw new Error(`Unsupported merge action: ${action}`);
}

function handleGitTag({ repoPath, action, tagName, targetCommit, message }) {
  const cwd = validateRepoPath(repoPath);
  const currentBranch = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);

  if (action === 'list-untagged') {
    const latestTag = safeGit(cwd, ['describe', '--tags', '--abbrev=0']);
    const range = latestTag ? `${latestTag}..HEAD` : 'HEAD';
    const commitsOut = safeGit(cwd, ['log', range, '--oneline']);
    const mergesOut = safeGit(cwd, ['log', range, '--merges', '--oneline']);
    return {
      currentBranch,
      latestTag,
      isInitialRelease: !latestTag,
      commitsSinceLatestTag: commitsOut ? commitsOut.split('\n').filter(Boolean) : [],
      mergeCommitsSinceLatestTag: mergesOut ? mergesOut.split('\n').filter(Boolean) : [],
    };
  }

  if (action === 'create') {
    const dirtyFiles = getTrackedDirtyLines(cwd);
    if (dirtyFiles.length > 0) {
      return { success: false, code: 'DIRTY_WORKTREE', message: '打標籤前工作區必須保持乾淨。', dirtyFiles };
    }
    if (currentBranch !== 'main' && currentBranch !== 'master') {
      return { success: false, code: 'NOT_ON_MAIN', message: '標記版本號必須在 main 主分支上執行。', currentBranch };
    }

    const cleanTag = assertSafeRefName(tagName, 'tagName');
    const tagMsg = typeof message === 'string' && message.trim() ? message.trim() : `Release ${cleanTag}`;
    const args = ['tag', '-a', cleanTag, '-m', tagMsg];
    if (targetCommit) {
      args.push(assertSafeRefName(targetCommit, 'targetCommit'));
    }
    runGit(cwd, args);
    return { success: true, action, tagName: cleanTag, message: tagMsg, targetCommit: targetCommit || 'HEAD' };
  }

  throw new Error(`Unsupported tag action: ${action}`);
}

function handleGitInit({ repoPath, defaultBranch = 'main' }) {
  const cwd = validateRepoPath(repoPath);
  const targetBranch = assertSafeRefName(defaultBranch, 'defaultBranch');
  const alreadyRepo = safeGit(cwd, ['rev-parse', '--is-inside-work-tree']) === 'true';
  let hasHead = alreadyRepo ? safeGit(cwd, ['rev-parse', '--verify', 'HEAD']) !== null : false;

  if (alreadyRepo && hasHead) {
    const dirtyFiles = getTrackedDirtyLines(cwd);
    if (dirtyFiles.length > 0) {
      return {
        success: false,
        code: 'DIRTY_WORKTREE',
        dirtyFiles,
        message: '偵測到工作區尚有已追蹤檔案之未提交變更，初始化技能不處理既有程式碼提交。',
      };
    }
  } else if (!alreadyRepo) {
    runGit(cwd, ['init']);
    hasHead = safeGit(cwd, ['rev-parse', '--verify', 'HEAD']) !== null;
  }

  const currentBranch = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
  const primaryRemote = resolvePrimaryRemote(cwd);
  const remoteTargetRef = primaryRemote ? `refs/remotes/${primaryRemote}/${targetBranch}` : null;
  const remoteTargetShort = primaryRemote ? `${primaryRemote}/${targetBranch}` : null;

  if (!hasHead) {
    runGit(cwd, ['symbolic-ref', 'HEAD', `refs/heads/${targetBranch}`], { noOptionalLocks: false });
  } else if (currentBranch === 'master' && targetBranch !== 'master') {
    runGit(cwd, ['branch', '-m', 'master', targetBranch]);
  } else if (safeGit(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${targetBranch}`]) === null) {
    if (remoteTargetRef && safeGit(cwd, ['show-ref', '--verify', '--quiet', remoteTargetRef]) !== null) {
      if (!currentBranch) {
        runGit(cwd, ['checkout', '-B', targetBranch, '--track', remoteTargetShort]);
      } else {
        runGit(cwd, ['branch', '--track', targetBranch, remoteTargetShort]);
      }
    } else if (!currentBranch) {
      runGit(cwd, ['checkout', '-b', targetBranch]);
    } else {
      runGit(cwd, ['branch', targetBranch]);
    }
  }

  let upstreamLinked = null;
  if (hasHead && remoteTargetRef && safeGit(cwd, ['rev-parse', '--verify', remoteTargetRef])) {
    runGit(cwd, ['branch', `--set-upstream-to=${remoteTargetShort}`, targetBranch]);
    upstreamLinked = remoteTargetShort;
  }

  return {
    success: true,
    alreadyRepo,
    hasHead,
    currentBranch: safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']) || targetBranch,
    upstreamLinked,
  };
}

const repoPathProp = {
  type: 'string',
  description: 'Absolute path to the target Git repository or workspace root.',
};

export const GIT_TOOLS = [
  {
    definition: {
      name: 'git_repo_status',
      description: 'Inspect complete local Git repository state in one read-only call (branch, conflicts, dirty/untracked counts, ahead/behind, merged-into-main check including squash-tree, and latest/previous tags).',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: { repoPath: repoPathProp },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitRepoStatus,
  },
  {
    definition: {
      name: 'git_fetch',
      description: 'Fetch all remotes and tags (--all --prune --tags) and safely fast-forward non-current local branches without touching the current workspace.',
      annotations: { readOnlyHint: false, idempotentHint: true },
      inputSchema: {
        type: 'object',
        properties: { repoPath: repoPathProp },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitFetch,
  },
  {
    definition: {
      name: 'git_pull_status',
      description: 'Diagnose pull readiness for the current branch (BEHIND_CAN_FAST_FORWARD, CLEAN_UP_TO_DATE, AHEAD_ONLY, DIRTY_WORKTREE, DIVERGED, NO_UPSTREAM, DETACHED_HEAD).',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: { repoPath: repoPathProp },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitPullStatus,
  },
  {
    definition: {
      name: 'git_inspect_untracked',
      description: 'List and categorize untracked files (source, config, build, docs, test, style, temp, assets, others) with sizes and line previews.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: { repoPath: repoPathProp },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitInspectUntracked,
  },
  {
    definition: {
      name: 'git_analyze_changes',
      description: 'Collect staged and unstaged diffs, stats, recent commits, and branches for Conventional Commit grouping (pure local read-only by default).',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          fetchFirst: { type: 'boolean', description: 'Optional: run git fetch before analyzing (default false).' },
          includeUnstaged: { type: 'boolean', description: 'Include unstaged diff/stat (default true).' },
          maxDiffChars: { type: 'integer', description: 'Max characters per diff output (default 40000).' },
        },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitAnalyzeChanges,
  },
  {
    definition: {
      name: 'git_branch_guard',
      description: 'Ensure commits happen on an appropriate branch: switch/create <kind>/<name> when on main/master or detached HEAD, or confirm direct commit.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          kind: { type: 'string', description: 'Branch prefix type (e.g. feature, fix, docs, release) or "direct"/"main".' },
          name: { type: 'string', description: 'Branch slug or full name (required unless kind is direct/main).' },
        },
        required: ['repoPath', 'kind'],
        additionalProperties: false,
      },
    },
    handler: handleGitBranchGuard,
  },
  {
    definition: {
      name: 'git_commit',
      description: 'Create a Git commit with normalized Conventional Commits trailers and Generated-by attribution. When files[] is provided, commits only those files without clobbering other staged changes.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          message: { type: 'string', description: 'Full commit message including Generated-by trailer.' },
          files: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of repository-relative file paths to commit exclusively.',
          },
        },
        required: ['repoPath', 'message'],
        additionalProperties: false,
      },
    },
    handler: handleGitCommit,
  },
  {
    definition: {
      name: 'git_push',
      description: 'Safely push current branch and tags to remote after checking behind status, or delete a non-protected remote branch.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          remote: { type: 'string', description: 'Remote name (default "origin").' },
          setUpstream: { type: 'boolean', description: 'Pass -u when pushing (default true).' },
          followTags: { type: 'boolean', description: 'Pass --follow-tags when pushing (default true).' },
          deleteRemoteBranch: { type: 'string', description: 'If set, deletes this remote branch instead of pushing HEAD.' },
        },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitPush,
  },
  {
    definition: {
      name: 'git_pull',
      description: 'Execute a safe pull mode (ff-only, rebase, no-rebase, stash-and-pull, set-upstream-and-pull, pull-main, or abort).',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          mode: {
            type: 'string',
            enum: ['ff-only', 'rebase', 'no-rebase', 'stash-and-pull', 'set-upstream-and-pull', 'pull-main', 'abort'],
            description: 'Pull strategy (default "ff-only").',
          },
          remote: { type: 'string', description: 'Remote name (default "origin").' },
          branch: { type: 'string', description: 'Optional branch name for set-upstream-and-pull or pull-main.' },
        },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitPull,
  },
  {
    definition: {
      name: 'git_merge',
      description: 'Merge a feature/fix branch into main with --no-ff, checkout a branch, or safely delete a merged local branch.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          action: {
            type: 'string',
            enum: ['merge-to-default', 'delete-local-branch', 'checkout'],
            description: 'Merge workflow operation to execute.',
          },
          sourceBranch: { type: 'string', description: 'Source branch to merge or delete.' },
          targetBranch: { type: 'string', description: 'Target branch (defaults to main/master).' },
          forceDelete: { type: 'boolean', description: 'Use -D instead of -d for squash-merged local branches.' },
        },
        required: ['repoPath', 'action'],
        additionalProperties: false,
      },
    },
    handler: handleGitMerge,
  },
  {
    definition: {
      name: 'git_tag',
      description: 'List untagged commits/merges since the latest tag or create an annotated SemVer tag on main/master.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          action: { type: 'string', enum: ['list-untagged', 'create'], description: 'Tag operation.' },
          tagName: { type: 'string', description: 'Tag name (e.g. v1.2.0) when action is "create".' },
          targetCommit: { type: 'string', description: 'Optional target commit hash when action is "create".' },
          message: { type: 'string', description: 'Optional annotation message (defaults to "Release <tagName>").' },
        },
        required: ['repoPath', 'action'],
        additionalProperties: false,
      },
    },
    handler: handleGitTag,
  },
  {
    definition: {
      name: 'git_init',
      description: 'Initialize a Git repository with a clean main branch and link origin/main if present.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          defaultBranch: { type: 'string', description: 'Main branch name (default "main").' },
        },
        required: ['repoPath'],
        additionalProperties: false,
      },
    },
    handler: handleGitInit,
  },
];
