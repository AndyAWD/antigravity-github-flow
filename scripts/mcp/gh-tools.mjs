import { assertSafeRefName, detectDefaultBranch, runGh, safeGit, validateRepoPath } from './git-exec.mjs';

function checkGhAuthStatus(repoPath) {
  try {
    const out = runGh(repoPath, ['auth', 'status'], { timeout: 10000 }).trim();
    return { installed: true, authenticated: true, output: out };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { installed: false, authenticated: false, output: 'gh CLI is not installed.' };
    }
    const output = `${err?.stdout || ''}\n${err?.stderr || err?.message || ''}`.trim();
    return { installed: true, authenticated: false, output };
  }
}

function getTrackedDirtyLines(repoPath) {
  const raw = safeGit(repoPath, ['status', '--untracked-files=no', '--porcelain']);
  return raw ? raw.split('\n').filter(Boolean) : [];
}

function handleGhPr({ repoPath, action, title, body, base, draft = false }) {
  const cwd = validateRepoPath(repoPath);

  if (action === 'auth-status') {
    return checkGhAuthStatus(cwd);
  }

  if (action === 'view') {
    try {
      const raw = runGh(cwd, ['pr', 'view', '--json', 'state,url,number,title'], { timeout: 15000 }).trim();
      return { exists: true, pr: JSON.parse(raw) };
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return { exists: false, installed: false, message: 'gh CLI is not installed.' };
      }
      return { exists: false, installed: true, message: (err.stderr || err.message || '').trim() };
    }
  }

  if (action === 'create') {
    const dirtyFiles = getTrackedDirtyLines(cwd);
    if (dirtyFiles.length > 0) {
      return {
        success: false,
        code: 'DIRTY_WORKTREE',
        dirtyFiles,
        message: '工作區尚有已追蹤檔案之未提交變更，請先完成提交流程後再發起 PR。',
      };
    }

    const currentBranch = safeGit(cwd, ['symbolic-ref', '--short', 'HEAD']);
    if (!currentBranch || currentBranch === 'main' || currentBranch === 'master') {
      return {
        success: false,
        code: 'INVALID_BRANCH',
        currentBranch,
        message: 'PR 必須由非 main/master 的工作分支發起。',
      };
    }

    if (typeof title !== 'string' || !title.trim()) {
      throw new Error('title is required when creating a PR.');
    }
    if (typeof body !== 'string' || !body.trim()) {
      throw new Error('body is required when creating a PR.');
    }

    const targetBase = base ? assertSafeRefName(base, 'base') : detectDefaultBranch(cwd);
    const args = ['pr', 'create', '--title', title.trim(), '--body', body.trim(), '--base', targetBase];
    if (draft) args.push('--draft');

    const stdout = runGh(cwd, args, { timeout: 30000 }).trim();
    const urlMatch = stdout.match(/https:\/\/\S+/);
    return {
      success: true,
      url: urlMatch ? urlMatch[0] : stdout,
      base: targetBase,
      head: currentBranch,
      stdout,
    };
  }

  throw new Error(`Unsupported gh_pr action: ${action}`);
}

function handleGhRelease({ repoPath, action, tag, title, notes, draft = false, prerelease = false }) {
  const cwd = validateRepoPath(repoPath);

  if (action === 'auth-status') {
    return checkGhAuthStatus(cwd);
  }

  if (action === 'create') {
    const dirtyFiles = getTrackedDirtyLines(cwd);
    if (dirtyFiles.length > 0) {
      return {
        success: false,
        code: 'DIRTY_WORKTREE',
        dirtyFiles,
        message: 'GitHub Release 發布前工作區必須保持乾淨，請先完成提交。',
      };
    }

    const cleanTag = assertSafeRefName(tag, 'tag');
    if (typeof notes !== 'string' || !notes.trim()) {
      throw new Error('notes is required when creating a GitHub Release.');
    }

    const releaseTitle = typeof title === 'string' && title.trim() ? title.trim() : cleanTag;
    const args = ['release', 'create', cleanTag, '--title', releaseTitle, '--notes', notes.trim()];
    if (draft) args.push('--draft');
    if (prerelease) args.push('--prerelease');

    const stdout = runGh(cwd, args, { timeout: 30000 }).trim();
    const urlMatch = stdout.match(/https:\/\/\S+/);
    return {
      success: true,
      tag: cleanTag,
      url: urlMatch ? urlMatch[0] : stdout,
      stdout,
    };
  }

  throw new Error(`Unsupported gh_release action: ${action}`);
}

const repoPathProp = {
  type: 'string',
  description: 'Absolute path to the target Git repository or workspace root.',
};

export const GH_TOOLS = [
  {
    definition: {
      name: 'gh_pr',
      description: 'Check GitHub CLI auth status, view existing PR for current branch, or create a Pull Request via gh CLI.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          action: { type: 'string', enum: ['auth-status', 'view', 'create'], description: 'PR action.' },
          title: { type: 'string', description: 'PR title (required for "create").' },
          body: { type: 'string', description: 'PR body markdown (required for "create").' },
          base: { type: 'string', description: 'Base branch (defaults to main/master).' },
          draft: { type: 'boolean', description: 'Create as draft PR.' },
        },
        required: ['repoPath', 'action'],
        additionalProperties: false,
      },
    },
    handler: handleGhPr,
  },
  {
    definition: {
      name: 'gh_release',
      description: 'Check GitHub CLI auth status or publish a GitHub Release with bilingual release notes via gh CLI.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          action: { type: 'string', enum: ['auth-status', 'create'], description: 'Release action.' },
          tag: { type: 'string', description: 'Version tag (required for "create", e.g. v1.0.0).' },
          title: { type: 'string', description: 'Release title (defaults to tag).' },
          notes: { type: 'string', description: 'Release notes markdown (required for "create").' },
          draft: { type: 'boolean', description: 'Create as draft release.' },
          prerelease: { type: 'boolean', description: 'Mark as pre-release.' },
        },
        required: ['repoPath', 'action'],
        additionalProperties: false,
      },
    },
    handler: handleGhRelease,
  },
];
