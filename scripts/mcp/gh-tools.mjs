import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateReleaseNotesFormat } from '../shared/docs-validators.mjs';
import { assertSafeRefName, detectDefaultBranch, runGh, safeGit, validateRepoPath } from './git-exec.mjs';

export { validateReleaseNotesFormat };

const FALLBACK_RELEASE_TEMPLATE = `### What's Changed

#### English

- **Feat:** {{FEAT_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}
- **Fix:** {{FIX_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}
- **Refactor:** {{REFACTOR_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}
- **Perf:** {{PERF_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}
- **Style:** {{STYLE_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}
- **Test:** {{TEST_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}
- **Docs:** {{DOCS_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}
- **Chore:** {{CHORE_DESCRIPTION_EN}} by @{{CONTRIBUTOR_USERNAME}}

#### 繁體中文

- **新功能:** {{FEAT_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}
- **修正:** {{FIX_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}
- **重構:** {{REFACTOR_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}
- **效能:** {{PERF_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}
- **樣式:** {{STYLE_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}
- **測試:** {{TEST_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}
- **文件:** {{DOCS_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}
- **雜項:** {{CHORE_DESCRIPTION_ZH}} by @{{CONTRIBUTOR_USERNAME}}

**Full Changelog**: https://github.com/{{GITHUB_USERNAME}}/{{PROJECT_NAME}}/compare/{{PREVIOUS_TAG}}...{{CURRENT_TAG}}`;

function loadReleaseTemplate() {
  try {
    const templatePath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../templates/RELEASE.template.md'
    );
    const content = readFileSync(templatePath, 'utf8').trim();
    return content || FALLBACK_RELEASE_TEMPLATE;
  } catch {
    return FALLBACK_RELEASE_TEMPLATE;
  }
}

function assertSafePrTarget(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('pr must be a non-empty string when provided.');
  }
  const trimmed = value.trim();
  if (trimmed.startsWith('-')) {
    throw new Error(`pr must not start with "-": ${trimmed}`);
  }
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new Error(`pr contains control characters or whitespace: ${trimmed}`);
  }
  return trimmed;
}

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

function classifyGhViewError(err, kind = 'pr') {
  if (err && err.code === 'ENOENT') {
    return { installed: false, reason: 'gh_not_installed', message: 'gh CLI is not installed.' };
  }
  const msg = (err?.stderr || err?.stdout || err?.message || '').trim();
  let reason = 'api_or_network_error';
  const isResourceNotFound =
    kind === 'release' ? /\brelease not found\b/i.test(msg) : /\bno pull requests found\b/i.test(msg);
  if (isResourceNotFound) {
    reason = 'not_found';
  } else if (/not logged into|auth login|HTTP 401|Bad credentials|authentication/i.test(msg)) {
    reason = 'not_authenticated';
  } else if (/none of the git remotes|known GitHub host|could not determine base repository/i.test(msg)) {
    reason = 'not_github_remote';
  }
  return { installed: true, reason, message: msg || `Failed to view ${kind}.` };
}

function handleGhPr({ repoPath, action, pr, title, body, base, draft }) {
  const cwd = validateRepoPath(repoPath);

  if (action === 'auth-status') {
    return checkGhAuthStatus(cwd);
  }

  if (action === 'view') {
    try {
      const raw = runGh(cwd, ['pr', 'view', '--json', 'state,url,number,title,headRefOid'], { timeout: 15000 }).trim();
      const prData = JSON.parse(raw);
      const headSha = safeGit(cwd, ['rev-parse', 'HEAD']);
      return {
        exists: true,
        pr: prData,
        headSha,
        headMatchesPr: Boolean(prData && prData.headRefOid && headSha && prData.headRefOid === headSha),
      };
    } catch (err) {
      const info = classifyGhViewError(err, 'pr');
      return { exists: false, ...info };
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
    const args = ['pr', 'create', '--title', title.trim(), '--body-file', '-', '--base', targetBase];
    if (draft === true) args.push('--draft');

    const stdout = runGh(cwd, args, { timeout: 30000, input: body.trim() }).trim();
    const urlMatch = stdout.match(/https:\/\/\S+/);
    return {
      success: true,
      url: urlMatch ? urlMatch[0] : stdout,
      base: targetBase,
      head: currentBranch,
      stdout,
    };
  }

  if (action === 'edit') {
    const hasTitle = typeof title === 'string' && title.trim().length > 0;
    const hasBody = typeof body === 'string' && body.trim().length > 0;
    const hasBase = typeof base === 'string' && base.trim().length > 0;
    if (!hasTitle && !hasBody && !hasBase) {
      throw new Error('At least one of title, body, or base is required when editing a PR.');
    }

    const args = ['pr', 'edit'];
    if (typeof pr === 'string' && pr.trim()) {
      args.push(assertSafePrTarget(pr));
    }
    if (hasTitle) {
      args.push('--title', title.trim());
    }
    if (hasBase) {
      args.push('--base', assertSafeRefName(base, 'base'));
    }
    let input;
    if (hasBody) {
      args.push('--body-file', '-');
      input = body.trim();
    }

    const stdout = runGh(cwd, args, { timeout: 30000, ...(input !== undefined ? { input } : {}) }).trim();
    const urlMatch = stdout.match(/https:\/\/\S+/);
    return {
      success: true,
      url: urlMatch ? urlMatch[0] : stdout,
      stdout,
    };
  }

  throw new Error(`Unsupported gh_pr action: ${action}`);
}

function handleGhRelease({
  repoPath,
  action,
  tag,
  title,
  notes,
  draft,
  prerelease,
  limit,
  allowCustomFormat = false,
}) {
  const cwd = validateRepoPath(repoPath);

  if (action === 'auth-status') {
    return checkGhAuthStatus(cwd);
  }

  if (action === 'view') {
    const args = ['release', 'view'];
    if (typeof tag === 'string' && tag.trim()) {
      args.push(assertSafeRefName(tag, 'tag'));
    }
    args.push('--json', 'tagName,name,body,url,isDraft,isPrerelease,publishedAt');

    try {
      const raw = runGh(cwd, args, { timeout: 15000 }).trim();
      return { exists: true, release: JSON.parse(raw) };
    } catch (err) {
      const info = classifyGhViewError(err, 'release');
      return { exists: false, ...info };
    }
  }

  if (action === 'list') {
    let safeLimit = 10;
    if (limit !== undefined) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
        throw new Error('limit must be an integer between 1 and 50.');
      }
      safeLimit = limit;
    }

    try {
      const raw = runGh(
        cwd,
        [
          'release',
          'list',
          '--limit',
          String(safeLimit),
          '--json',
          'tagName,name,isDraft,isPrerelease,isLatest,publishedAt',
        ],
        { timeout: 15000 }
      ).trim();
      return { installed: true, releases: JSON.parse(raw) };
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return { installed: false, releases: [], message: 'gh CLI is not installed.' };
      }
      throw err;
    }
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

    const trimmedNotes = notes.trim();
    if (allowCustomFormat !== true) {
      const { valid, issues } = validateReleaseNotesFormat(trimmedNotes);
      if (!valid) {
        return {
          success: false,
          code: 'INVALID_RELEASE_NOTES_FORMAT',
          issues,
          expectedTemplate: loadReleaseTemplate(),
          message:
            '發布說明未符合外掛標準雙語範本（RELEASE.template.md）。請依 issues 與 expectedTemplate 修正後重試；若使用者明確要求自訂格式，請傳入 allowCustomFormat: true。',
        };
      }
    }

    const releaseTitle = typeof title === 'string' && title.trim() ? title.trim() : cleanTag;
    const args = ['release', 'create', cleanTag, '--title', releaseTitle, '--notes-file', '-'];
    if (draft === true) args.push('--draft');
    if (prerelease === true) args.push('--prerelease');

    const stdout = runGh(cwd, args, { timeout: 30000, input: trimmedNotes }).trim();
    const urlMatch = stdout.match(/https:\/\/\S+/);
    return {
      success: true,
      tag: cleanTag,
      url: urlMatch ? urlMatch[0] : stdout,
      stdout,
    };
  }

  if (action === 'edit') {
    const cleanTag = assertSafeRefName(tag, 'tag');
    const hasTitle = typeof title === 'string' && title.trim().length > 0;
    const hasNotes = typeof notes === 'string' && notes.trim().length > 0;
    const hasDraft = typeof draft === 'boolean';
    const hasPrerelease = typeof prerelease === 'boolean';

    if (!hasTitle && !hasNotes && !hasDraft && !hasPrerelease) {
      throw new Error('At least one of title, notes, draft, or prerelease is required when editing a GitHub Release.');
    }

    const trimmedNotes = hasNotes ? notes.trim() : undefined;
    if (hasNotes && allowCustomFormat !== true) {
      const { valid, issues } = validateReleaseNotesFormat(trimmedNotes);
      if (!valid) {
        return {
          success: false,
          code: 'INVALID_RELEASE_NOTES_FORMAT',
          issues,
          expectedTemplate: loadReleaseTemplate(),
          message:
            '發布說明未符合外掛標準雙語範本（RELEASE.template.md）。請依 issues 與 expectedTemplate 修正後重試；若使用者明確要求自訂格式，請傳入 allowCustomFormat: true。',
        };
      }
    }

    const args = ['release', 'edit', cleanTag];
    if (hasTitle) {
      args.push('--title', title.trim());
    }
    let input;
    if (hasNotes) {
      args.push('--notes-file', '-');
      input = trimmedNotes;
    }
    if (hasDraft) {
      args.push(`--draft=${draft}`);
    }
    if (hasPrerelease) {
      args.push(`--prerelease=${prerelease}`);
    }

    const stdout = runGh(cwd, args, { timeout: 30000, ...(input !== undefined ? { input } : {}) }).trim();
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
      description:
        'Check GitHub CLI auth status, view existing PR for current branch, create a Pull Request, or edit an existing PR via gh CLI.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          action: { type: 'string', enum: ['auth-status', 'view', 'create', 'edit'], description: 'PR action.' },
          pr: { type: 'string', description: 'Optional PR number, URL, or branch name (for "edit"; defaults to current branch PR).' },
          title: { type: 'string', description: 'PR title (required for "create", optional for "edit").' },
          body: { type: 'string', description: 'PR body markdown (required for "create", optional for "edit").' },
          base: { type: 'string', description: 'Base branch (defaults to main/master for "create", optional for "edit").' },
          draft: { type: 'boolean', description: 'Create as draft PR (for "create").' },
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
      description:
        'Check GitHub CLI auth status, view or list releases, create a GitHub Release, or edit an existing release with validated bilingual release notes via gh CLI.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          repoPath: repoPathProp,
          action: {
            type: 'string',
            enum: ['auth-status', 'view', 'list', 'create', 'edit'],
            description: 'Release action.',
          },
          tag: { type: 'string', description: 'Version tag (required for "create" and "edit", optional for "view", e.g. v1.0.0).' },
          title: { type: 'string', description: 'Release title (defaults to tag on "create", optional for "edit").' },
          notes: { type: 'string', description: 'Release notes markdown (required for "create", optional for "edit").' },
          draft: { type: 'boolean', description: 'Set draft status ("create" or "edit").' },
          prerelease: { type: 'boolean', description: 'Set pre-release status ("create" or "edit").' },
          limit: { type: 'integer', description: 'Maximum number of releases to list (1-50, for "list", defaults to 10).' },
          allowCustomFormat: {
            type: 'boolean',
            description: 'Bypass RELEASE.template.md bilingual format validation when user explicitly requests a custom format.',
          },
        },
        required: ['repoPath', 'action'],
        additionalProperties: false,
      },
    },
    handler: handleGhRelease,
  },
];
