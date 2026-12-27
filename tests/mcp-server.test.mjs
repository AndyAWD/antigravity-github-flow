import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateReleaseNotesFormat } from '../scripts/mcp/gh-tools.mjs';
import { shouldDisableOptionalLocks } from '../scripts/mcp/git-exec.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '../scripts/mcp/server.mjs');

class McpTestClient {
  constructor(useContentLength = false, extraEnv = {}) {
    this.useContentLength = useContentLength;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.proc = spawn(process.execPath, [SERVER_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...extraEnv },
    });
    this.stderr = '';
    this.proc.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString('utf8');
    });
    this.proc.stdout.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.#drain();
    });
  }

  #drain() {
    while (this.buffer.length > 0) {
      const preview = this.buffer.subarray(0, Math.min(this.buffer.length, 32)).toString('utf8');
      if (preview.startsWith('Content-Length:')) {
        const headerEnd = this.buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const headerStr = this.buffer.subarray(0, headerEnd).toString('utf8');
        const match = /Content-Length:\s*(\d+)/i.exec(headerStr);
        const contentLen = match ? Number(match[1]) : 0;
        const totalLen = headerEnd + 4 + contentLen;
        if (this.buffer.length < totalLen) return;
        const body = this.buffer.subarray(headerEnd + 4, totalLen).toString('utf8');
        this.buffer = this.buffer.subarray(totalLen);
        this.#dispatch(body);
      } else {
        const nl = this.buffer.indexOf(0x0a);
        if (nl === -1) return;
        const line = this.buffer.subarray(0, nl).toString('utf8').trim();
        this.buffer = this.buffer.subarray(nl + 1);
        if (line) this.#dispatch(line);
      }
    }
  }

  #dispatch(raw) {
    const msg = JSON.parse(raw);
    if (msg.id !== undefined && msg.id !== null && this.pending.has(msg.id)) {
      const { resolve } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      resolve(msg);
    }
  }

  sendRaw(rawStr) {
    if (this.useContentLength) {
      const len = Buffer.byteLength(rawStr, 'utf8');
      this.proc.stdin.write(`Content-Length: ${len}\r\n\r\n${rawStr}`);
    } else {
      this.proc.stdin.write(`${rawStr}\n`);
    }
  }

  request(method, params) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${method} (id=${id})`));
      }, 15000);
      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
      this.sendRaw(payload);
    });
  }

  notify(method, params) {
    this.sendRaw(JSON.stringify({ jsonrpc: '2.0', method, params }));
  }

  async callTool(name, args) {
    const res = await this.request('tools/call', { name, arguments: args });
    assert.ok(!res.error, `Unexpected RPC error for ${name}: ${JSON.stringify(res.error)}`);
    const text = res.result?.content?.[0]?.text || '{}';
    return { isError: Boolean(res.result?.isError), data: JSON.parse(text) };
  }

  async close() {
    this.proc.stdin.end();
    await new Promise((resolve) => this.proc.on('close', resolve));
  }
}

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

test('MCP stdio protocol: newline-delimited and Content-Length framing + 14 tools', async () => {
  for (const useContentLength of [false, true]) {
    const client = new McpTestClient(useContentLength);
    try {
      const initRes = await client.request('initialize', { protocolVersion: '2025-03-26', capabilities: {} });
      assert.equal(initRes.result.serverInfo.name, 'antigravity-github-flow-git');
      client.notify('notifications/initialized', {});

      const pingRes = await client.request('ping', {});
      assert.deepEqual(pingRes.result, {});

      const listRes = await client.request('tools/list', {});
      const names = listRes.result.tools.map((t) => t.name).sort();
      assert.equal(names.length, 14);
      assert.deepEqual(names, [
        'gh_pr',
        'gh_release',
        'git_analyze_changes',
        'git_branch_guard',
        'git_commit',
        'git_fetch',
        'git_init',
        'git_inspect_untracked',
        'git_merge',
        'git_pull',
        'git_pull_status',
        'git_push',
        'git_repo_status',
        'git_tag',
      ]);

      const unknownRes = await client.request('tools/call', { name: 'non_existent', arguments: {} });
      assert.equal(unknownRes.error.code, -32602);
    } finally {
      await client.close();
    }
  }
});

test('End-to-end GitHub Flow via MCP tools (including exclusive commit & index preservation)', async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-mcp-test-'));
  const remoteDir = path.join(tmpRoot, 'remote.git');
  const repoDir = path.join(tmpRoot, 'repo');
  const cloneDir = path.join(tmpRoot, 'clone');

  const client = new McpTestClient(false);
  try {
    await client.request('initialize', { protocolVersion: '2025-03-26', capabilities: {} });
    client.notify('notifications/initialized', {});

    execFileSync('git', ['init', '--bare', remoteDir], { encoding: 'utf8' });
    execFileSync('mkdir', ['-p', repoDir]);

    const preStatus = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(preStatus.data.isRepo, false);

    const initRes = await client.callTool('git_init', { repoPath: repoDir, defaultBranch: 'main' });
    assert.equal(initRes.data.success, true);
    assert.equal(initRes.data.currentBranch, 'main');

    git(repoDir, ['config', 'user.name', 'Test User']);
    git(repoDir, ['config', 'user.email', 'test@example.com']);
    git(repoDir, ['remote', 'add', 'origin', remoteDir]);

    writeFileSync(path.join(repoDir, 'README.md'), '# Demo\n', 'utf8');
    const firstCommit = await client.callTool('git_commit', {
      repoPath: repoDir,
      message: 'chore: 初始化專案',
      files: ['README.md'],
    });
    assert.equal(firstCommit.isError, false);
    assert.match(firstCommit.data.message, /Generated-by: Google Antigravity/);

    const pushMain = await client.callTool('git_push', { repoPath: repoDir });
    assert.equal(pushMain.data.success, true);

    // 測試 git_commit(files) 不會吃掉其他已暫存檔案，並能清除 Co-authored-by: Google Antigravity
    writeFileSync(path.join(repoDir, 'staged-other.txt'), 'keep staged\n', 'utf8');
    git(repoDir, ['add', 'staged-other.txt']);
    writeFileSync(path.join(repoDir, 'target.txt'), 'only commit me\n', 'utf8');

    const untracked = await client.callTool('git_inspect_untracked', { repoPath: repoDir });
    assert.equal(untracked.data.total, 1);
    assert.equal(untracked.data.groups[0].files[0].path, 'target.txt');

    const analyzed = await client.callTool('git_analyze_changes', { repoPath: repoDir });
    assert.equal(analyzed.data.currentBranch, 'main');
    assert.match(analyzed.data.stagedStat, /staged-other\.txt/);

    const guardRes = await client.callTool('git_branch_guard', {
      repoPath: repoDir,
      kind: 'feature',
      name: 'demo',
    });
    assert.equal(guardRes.data.currentBranch, 'feature/demo');

    const exclusiveCommit = await client.callTool('git_commit', {
      repoPath: repoDir,
      message: 'feat(demo): 新增目標檔案\\n\\nCo-authored-by: Google Antigravity\nGenerated-by: Gemini 4 Neon (High)',
      files: ['target.txt'],
    });
    assert.equal(exclusiveCommit.isError, false);
    assert.doesNotMatch(exclusiveCommit.data.message, /Co-authored-by:\s*Google Antigravity/i);
    assert.match(exclusiveCommit.data.message, /Generated-by: Gemini 4 Neon \(High\)/);

    const committedFiles = git(repoDir, ['show', '--name-only', '--pretty=format:', 'HEAD']).split('\n').filter(Boolean);
    assert.deepEqual(committedFiles, ['target.txt']);

    const stillStaged = git(repoDir, ['diff', '--cached', '--name-only']).split('\n').filter(Boolean);
    assert.deepEqual(stillStaged, ['staged-other.txt']);

    // 提交剩餘暫存檔案後再 push 與 merge
    await client.callTool('git_commit', { repoPath: repoDir, message: 'chore: 加入其他暫存檔案' });
    const pushFeature = await client.callTool('git_push', { repoPath: repoDir });
    assert.equal(pushFeature.data.success, true);

    // 模擬另一端推送到 origin/main，測試 git_fetch 與 git_pull
    execFileSync('git', ['clone', remoteDir, cloneDir], { encoding: 'utf8' });
    git(cloneDir, ['config', 'user.name', 'Clone User']);
    git(cloneDir, ['config', 'user.email', 'clone@example.com']);
    git(cloneDir, ['checkout', 'main']);
    writeFileSync(path.join(cloneDir, 'remote-note.txt'), 'from remote\n', 'utf8');
    git(cloneDir, ['add', 'remote-note.txt']);
    git(cloneDir, ['commit', '-m', 'docs: 遠端新增說明']);
    git(cloneDir, ['push', 'origin', 'main']);

    // 在 repoDir 仍在 feature/demo 時呼叫 git_fetch，應在背景自動快轉非當前分支 main
    const fetchRes = await client.callTool('git_fetch', { repoPath: repoDir });
    assert.equal(fetchRes.data.success, true);
    const mainUpdate = fetchRes.data.branchResults.find((b) => b.branch === 'main');
    assert.equal(mainUpdate.status, 'updated');

    // 在 feature/demo 上測試拒絕 tag
    const tagRefused = await client.callTool('git_tag', { repoPath: repoDir, action: 'create', tagName: 'v0.1.0' });
    assert.equal(tagRefused.data.success, false);
    assert.equal(tagRefused.data.code, 'NOT_ON_MAIN');

    // 合併 feature/demo 回 main 並清理分支
    const mergeRes = await client.callTool('git_merge', { repoPath: repoDir, action: 'merge-to-default' });
    assert.equal(mergeRes.data.success, true);
    assert.equal(mergeRes.data.targetBranch, 'main');

    const delLocal = await client.callTool('git_merge', {
      repoPath: repoDir,
      action: 'delete-local-branch',
      sourceBranch: 'feature/demo',
    });
    assert.equal(delLocal.data.success, true);

    // 在 main 上打標籤
    const untagged = await client.callTool('git_tag', { repoPath: repoDir, action: 'list-untagged' });
    assert.equal(untagged.data.isInitialRelease, true);
    assert.ok(untagged.data.commitsSinceLatestTag.length >= 2);

    const tagOk = await client.callTool('git_tag', { repoPath: repoDir, action: 'create', tagName: 'v0.2.0' });
    assert.equal(tagOk.data.success, true);

    const finalStatus = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(finalStatus.data.latestTag, 'v0.2.0');
    assert.equal(finalStatus.data.headIsTagged, true);
    assert.equal(finalStatus.data.previousTag, null);

    // 驗證 gh_pr / gh_release 參數與乾淨狀態防護
    const prRefused = await client.callTool('gh_pr', {
      repoPath: repoDir,
      action: 'create',
      title: 'test',
      body: 'test',
    });
    assert.equal(prRefused.data.success, false);
    assert.equal(prRefused.data.code, 'INVALID_BRANCH');

    const authStatus = await client.callTool('gh_release', { repoPath: repoDir, action: 'auth-status' });
    assert.equal(typeof authStatus.data.installed, 'boolean');

    // 確認無 stray stderr 以外的異常
    assert.equal(readFileSync(path.join(repoDir, 'remote-note.txt'), 'utf8'), 'from remote\n');
  } finally {
    await client.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('validateReleaseNotesFormat: accepts standard templates and rejects non-compliant formats', () => {
  const validCompareNotes = `### What's Changed

#### English

- **Feat:** Harden cross-platform dynamic Node.js launcher and hooks fallback mechanism by @AndyAWD
- **Fix:** Support \`save-both\` cross-layer isolation self-healing for invalid hardcoded paths by @AndyAWD

#### 繁體中文

- **新功能:** 強化跨平台動態 Node.js 啟動器與掛鉤退讓機制 by @AndyAWD
- **修正:** 支援 \`save-both\` 跨層隔離自癒失效硬編碼路徑 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-cli-statusline/compare/v2.2.1...v2.2.2`;

  assert.deepEqual(validateReleaseNotesFormat(validCompareNotes), { valid: true, issues: [] });

  const validInitialNotes = `### What's Changed

#### English

- **Feat:** Initialize GitHub Flow MCP server and bilingual skills by @AndyAWD

#### 繁體中文

- **新功能:** 初始化 GitHub Flow MCP 伺服器與雙語技能 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/commits/v0.1.0`;

  assert.deepEqual(validateReleaseNotesFormat(validInitialNotes), { valid: true, issues: [] });

  const missingAuthorAndPlaceholders = `### What's Changed

#### English

- **Feat:** <英文功能摘要>
- **Fix:** Add guard without author by @<GitHub帳號>

#### 繁體中文

- **新功能:** 新增驗證器
- **修正:** 加入防呆 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/compare/<owner>...v1.0.1`;

  const gapRes = validateReleaseNotesFormat(missingAuthorAndPlaceholders);
  assert.equal(gapRes.valid, false);
  assert.ok(gapRes.issues.some((i) => i.includes('範本佔位符')));
  assert.ok(gapRes.issues.some((i) => i.includes('有效作者標註')));

  const validCodeSpanGenerics = `### What's Changed

#### English

- **Fix:** Handle \`Record<string, unknown>\` and \`<owner>/<repo>\` formatting by @AndyAWD

#### 繁體中文

- **修正:** 處理 \`Record<string, unknown>\` 與 \`<owner>/<repo>\` 格式 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/compare/v1.0.0...v1.0.1`;

  assert.deepEqual(validateReleaseNotesFormat(validCodeSpanGenerics), { valid: true, issues: [] });

  const nonCompliantHydrogenNotes = `## What's Changed (English)

**Feat:**
- \`c62d6e9\` feat(statusline): Harden cross-platform dynamic Node.js launcher by @AndyAWD

---

## 變更內容（繁體中文）

**新功能:**
- \`c62d6e9\` feat(statusline): 強化跨平台動態 Node.js 啟動器 — @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-cli-statusline/compare/v2.2.1...v2.2.2`;

  const badResult = validateReleaseNotesFormat(nonCompliantHydrogenNotes);
  assert.equal(badResult.valid, false);
  assert.ok(badResult.issues.some((i) => i.includes("### What's Changed")));
  assert.ok(badResult.issues.some((i) => i.includes('#### English')));
  assert.ok(badResult.issues.some((i) => i.includes('#### 繁體中文')));
  assert.ok(badResult.issues.some((i) => i.includes('獨立粗體段落')));
  assert.ok(badResult.issues.some((i) => i.includes('---')));

  const nonCompliantSubheadings = `### What's Changed

#### English

- **Feat:** \`c62d6e9\` feat(statusline): Harden launcher by @AndyAWD

#### 繁體中文

- **新功能:** feat(statusline): 強化啟動器 — @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-cli-statusline/compare/v2.2.1...v2.2.2`;

  const subRes = validateReleaseNotesFormat(nonCompliantSubheadings);
  assert.equal(subRes.valid, false);
  assert.ok(subRes.issues.some((i) => i.includes('裸 Commit SHA')));
  assert.ok(subRes.issues.some((i) => i.includes('慣例式前綴')));
  assert.ok(subRes.issues.some((i) => i.includes('by @帳號')));

  const emojiAndPlaceholderNotes = `### What's Changed

#### English

- **Feat:** {{FEAT_DESCRIPTION_EN}} 🚀 by @AndyAWD

#### 繁體中文

- **新功能:** 新增功能 ✨ by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/demo/compare/v1.0.0...v1.0.1`;

  const emojiRes = validateReleaseNotesFormat(emojiAndPlaceholderNotes);
  assert.equal(emojiRes.valid, false);
  assert.ok(emojiRes.issues.some((i) => i.includes('佔位符')));
  assert.ok(emojiRes.issues.some((i) => i.includes('Emoji')));
});

test('gh_release and gh_pr schemas and end-to-end execution with mock gh CLI', async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-gh-mock-'));
  const binDir = path.join(tmpRoot, 'bin');
  const repoDir = path.join(tmpRoot, 'repo');
  const logFile = path.join(tmpRoot, 'gh-calls.json');

  mkdirSync(binDir, { recursive: true });
  mkdirSync(repoDir, { recursive: true });
  writeFileSync(logFile, '[]', 'utf8');

  const fakeGhPath = path.join(binDir, 'gh');
  const fakeGhScript = `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';

const logFile = process.env.AGF_MOCK_GH_LOG;
const args = process.argv.slice(2);
let stdin = '';
if (args.includes('--notes-file') || args.includes('--body-file')) {
  stdin = readFileSync(0, 'utf8');
}
const calls = JSON.parse(readFileSync(logFile, 'utf8'));
calls.push({ args, stdin });
writeFileSync(logFile, JSON.stringify(calls, null, 2), 'utf8');

const [group, sub] = args;
if (group === 'release' && sub === 'view') {
  process.stdout.write(JSON.stringify({
    tagName: 'v2.2.2',
    name: 'v2.2.2',
    body: 'existing body',
    url: 'https://github.com/AndyAWD/demo/releases/tag/v2.2.2',
    isDraft: false,
    isPrerelease: false,
    publishedAt: '2026-12-06T12:00:00Z',
  }));
} else if (group === 'release' && sub === 'list') {
  process.stdout.write(JSON.stringify([
    {
      tagName: 'v2.2.2',
      name: 'v2.2.2',
      isDraft: false,
      isPrerelease: false,
      isLatest: true,
      publishedAt: '2026-12-06T12:00:00Z',
    },
  ]));
} else if (group === 'release' && (sub === 'create' || sub === 'edit')) {
  const tagArg = args[2] || 'v2.2.2';
  process.stdout.write(\`https://github.com/AndyAWD/demo/releases/tag/\${tagArg}\\n\`);
} else if (group === 'pr' && sub === 'edit') {
  process.stdout.write('https://github.com/AndyAWD/demo/pull/12\\n');
} else {
  process.stdout.write('ok\\n');
}
`;
  writeFileSync(fakeGhPath, fakeGhScript, 'utf8');
  chmodSync(fakeGhPath, 0o755);

  execFileSync('git', ['init', '-b', 'main', repoDir], { encoding: 'utf8' });
  git(repoDir, ['config', 'user.name', 'Test User']);
  git(repoDir, ['config', 'user.email', 'test@example.com']);
  writeFileSync(path.join(repoDir, 'README.md'), '# Demo\n', 'utf8');
  git(repoDir, ['add', 'README.md']);
  git(repoDir, ['commit', '-m', 'chore: init']);

  const client = new McpTestClient(false, {
    PATH: `${binDir}:${process.env.PATH || ''}`,
    AGF_MOCK_GH_LOG: logFile,
  });

  const validNotes = `### What's Changed

#### English

- **Feat:** Support gh_release view, list, and edit actions by @AndyAWD

#### 繁體中文

- **新功能:** 支援 gh_release 檢視、列舉與編輯操作 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/demo/compare/v2.2.1...v2.2.2`;

  try {
    await client.request('initialize', { protocolVersion: '2025-03-26', capabilities: {} });
    client.notify('notifications/initialized', {});

    const listRes = await client.request('tools/list', {});
    const ghReleaseTool = listRes.result.tools.find((t) => t.name === 'gh_release');
    const ghPrTool = listRes.result.tools.find((t) => t.name === 'gh_pr');
    assert.deepEqual(ghReleaseTool.inputSchema.properties.action.enum, [
      'auth-status',
      'view',
      'list',
      'create',
      'edit',
    ]);
    assert.ok(ghReleaseTool.inputSchema.properties.limit);
    assert.ok(ghReleaseTool.inputSchema.properties.allowCustomFormat);
    assert.deepEqual(ghPrTool.inputSchema.properties.action.enum, ['auth-status', 'view', 'create', 'edit']);
    assert.ok(ghPrTool.inputSchema.properties.pr);

    // 1. gh_release view
    const viewRes = await client.callTool('gh_release', { repoPath: repoDir, action: 'view', tag: 'v2.2.2' });
    assert.equal(viewRes.isError, false);
    assert.equal(viewRes.data.exists, true);
    assert.equal(viewRes.data.release.tagName, 'v2.2.2');

    // 2. gh_release list
    const listRelRes = await client.callTool('gh_release', { repoPath: repoDir, action: 'list', limit: 5 });
    assert.equal(listRelRes.isError, false);
    assert.equal(listRelRes.data.installed, true);
    assert.equal(listRelRes.data.releases.length, 1);

    // 3. gh_release create rejected for invalid format without invoking gh
    const beforeRejectCalls = JSON.parse(readFileSync(logFile, 'utf8')).length;
    const badCreateRes = await client.callTool('gh_release', {
      repoPath: repoDir,
      action: 'create',
      tag: 'v2.2.2',
      notes: '## Bad Format\n\n- `c62d6e9` feat: broken',
    });
    assert.equal(badCreateRes.isError, false);
    assert.equal(badCreateRes.data.success, false);
    assert.equal(badCreateRes.data.code, 'INVALID_RELEASE_NOTES_FORMAT');
    assert.ok(badCreateRes.data.issues.length > 0);
    assert.match(badCreateRes.data.expectedTemplate, /### What's Changed/);
    assert.equal(JSON.parse(readFileSync(logFile, 'utf8')).length, beforeRejectCalls);

    // 4. gh_release create succeeds with valid bilingual notes
    const goodCreateRes = await client.callTool('gh_release', {
      repoPath: repoDir,
      action: 'create',
      tag: 'v2.2.2',
      title: 'v2.2.2',
      notes: validNotes,
    });
    assert.equal(goodCreateRes.isError, false);
    assert.equal(goodCreateRes.data.success, true);
    assert.equal(goodCreateRes.data.url, 'https://github.com/AndyAWD/demo/releases/tag/v2.2.2');

    // 5. gh_release create with allowCustomFormat: true bypasses validation
    const customCreateRes = await client.callTool('gh_release', {
      repoPath: repoDir,
      action: 'create',
      tag: 'v2.2.3',
      notes: 'Custom format explicitly requested by user.',
      allowCustomFormat: true,
    });
    assert.equal(customCreateRes.isError, false);
    assert.equal(customCreateRes.data.success, true);

    // 6. gh_release edit works even with dirty worktree
    writeFileSync(path.join(repoDir, 'README.md'), '# Demo dirty\n', 'utf8');
    const editRelRes = await client.callTool('gh_release', {
      repoPath: repoDir,
      action: 'edit',
      tag: 'v2.2.2',
      title: 'v2.2.2',
      notes: validNotes,
      draft: false,
      prerelease: true,
    });
    assert.equal(editRelRes.isError, false);
    assert.equal(editRelRes.data.success, true);
    assert.equal(editRelRes.data.url, 'https://github.com/AndyAWD/demo/releases/tag/v2.2.2');

    // 7. gh_release edit without updatable fields returns error
    const emptyEditRelRes = await client.callTool('gh_release', {
      repoPath: repoDir,
      action: 'edit',
      tag: 'v2.2.2',
    });
    assert.equal(emptyEditRelRes.isError, true);

    // 8. gh_pr edit
    const editPrRes = await client.callTool('gh_pr', {
      repoPath: repoDir,
      action: 'edit',
      pr: '12',
      title: 'New Title',
      body: 'Updated body',
      base: 'main',
    });
    assert.equal(editPrRes.isError, false);
    assert.equal(editPrRes.data.success, true);
    assert.equal(editPrRes.data.url, 'https://github.com/AndyAWD/demo/pull/12');

    // 9. gh_pr edit without updatable fields returns error
    const emptyEditPrRes = await client.callTool('gh_pr', {
      repoPath: repoDir,
      action: 'edit',
    });
    assert.equal(emptyEditPrRes.isError, true);

    const recorded = JSON.parse(readFileSync(logFile, 'utf8'));
    assert.deepEqual(recorded[0].args, [
      'release',
      'view',
      'v2.2.2',
      '--json',
      'tagName,name,body,url,isDraft,isPrerelease,publishedAt',
    ]);
    assert.deepEqual(recorded[1].args, [
      'release',
      'list',
      '--limit',
      '5',
      '--json',
      'tagName,name,isDraft,isPrerelease,isLatest,publishedAt',
    ]);
    assert.deepEqual(recorded[2].args, ['release', 'create', 'v2.2.2', '--title', 'v2.2.2', '--notes-file', '-']);
    assert.equal(recorded[2].stdin, validNotes);
    assert.deepEqual(recorded[4].args, [
      'release',
      'edit',
      'v2.2.2',
      '--title',
      'v2.2.2',
      '--notes-file',
      '-',
      '--draft=false',
      '--prerelease=true',
    ]);
    assert.equal(recorded[4].stdin, validNotes);
    assert.deepEqual(recorded[5].args, ['pr', 'edit', '12', '--title', 'New Title', '--base', 'main', '--body-file', '-']);
    assert.equal(recorded[5].stdin, 'Updated body');
  } finally {
    await client.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('shouldDisableOptionalLocks guards read-only git subcommands without touching mutating ones', () => {
  assert.equal(shouldDisableOptionalLocks(['status', '--porcelain']), true);
  assert.equal(shouldDisableOptionalLocks(['diff']), true);
  assert.equal(shouldDisableOptionalLocks(['diff-files', '-p']), true);
  assert.equal(shouldDisableOptionalLocks(['ls-files', '-z']), true);
  assert.equal(shouldDisableOptionalLocks(['commit', '-m', 'x']), false);
  assert.equal(shouldDisableOptionalLocks(['add', '.']), false);
  assert.equal(shouldDisableOptionalLocks(['pull', '--ff-only']), false);
  assert.equal(shouldDisableOptionalLocks(['branch', '-vv'], { noOptionalLocks: true }), true);
  assert.equal(shouldDisableOptionalLocks(['status', '--porcelain'], { noOptionalLocks: false }), false);
  assert.equal(shouldDisableOptionalLocks(['symbolic-ref', '--short', 'HEAD']), true);
  assert.equal(shouldDisableOptionalLocks(['symbolic-ref', 'HEAD', 'refs/heads/main']), false);
});

test('Read-only MCP tools never rewrite .git/index or leave .git/index.lock behind', async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-lock-safe-'));
  const repoDir = path.join(tmpRoot, 'repo');
  mkdirSync(repoDir, { recursive: true });

  const client = new McpTestClient(false);
  try {
    await client.request('initialize', { protocolVersion: '2025-03-26', capabilities: {} });
    client.notify('notifications/initialized', {});

    execFileSync('git', ['init', '-b', 'main', repoDir], { encoding: 'utf8' });
    git(repoDir, ['config', 'user.name', 'Test User']);
    git(repoDir, ['config', 'user.email', 'test@example.com']);
    const appPath = path.join(repoDir, 'app.txt');
    writeFileSync(appPath, 'hello\n', 'utf8');
    git(repoDir, ['add', 'app.txt']);
    git(repoDir, ['commit', '-m', 'chore: init']);
    git(repoDir, ['remote', 'add', 'origin', 'https://example.com/demo.git']);

    const indexPath = path.join(repoDir, '.git', 'index');
    const lockPath = path.join(repoDir, '.git', 'index.lock');
    const oldTime = new Date('2020-01-01T00:00:00.000Z');
    utimesSync(indexPath, oldTime, oldTime);
    const touchedTime = new Date('2021-01-01T00:00:00.000Z');
    utimesSync(appPath, touchedTime, touchedTime);
    writeFileSync(path.join(repoDir, 'extra.txt'), 'untracked\n', 'utf8');

    for (const toolName of ['git_repo_status', 'git_pull_status', 'git_inspect_untracked', 'git_analyze_changes']) {
      const res = await client.callTool(toolName, { repoPath: repoDir });
      assert.equal(res.isError, false, `${toolName} should succeed`);
      if (toolName === 'git_pull_status') {
        assert.equal(res.data.status, 'NO_UPSTREAM_REMOTE_MISSING');
      }
      assert.equal(existsSync(lockPath), false, `${toolName} must not leave .git/index.lock`);
      assert.equal(
        Math.floor(statSync(indexPath).mtimeMs / 1000),
        Math.floor(oldTime.getTime() / 1000),
        `${toolName} must not rewrite .git/index`
      );
    }

    writeFileSync(appPath, 'hello\nworld\n', 'utf8');
    const dirtyRes = await client.callTool('git_analyze_changes', { repoPath: repoDir });
    assert.equal(dirtyRes.isError, false, 'git_analyze_changes should succeed with unstaged edits');
    assert.ok(dirtyRes.data.unstagedStat.includes('app.txt'), 'unstagedStat should report modified app.txt');
    assert.ok(dirtyRes.data.unstagedDiff.includes('+world'), 'unstagedDiff should include added line');
    assert.equal(existsSync(lockPath), false, 'git_analyze_changes must not leave .git/index.lock on dirty worktree');
    assert.equal(
      Math.floor(statSync(indexPath).mtimeMs / 1000),
      Math.floor(oldTime.getTime() / 1000),
      'git_analyze_changes must not rewrite .git/index on dirty worktree'
    );
  } finally {
    await client.close();
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Auto-next state machine edge cases in git_repo_status, git_init, git_pull(abort), and gh view', async () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-autonext-edge-'));
  const binDir = path.join(tmpRoot, 'bin');
  const logFile = path.join(tmpRoot, 'gh-edge.json');
  const repoDir = path.join(tmpRoot, 'repo');
  const noMainDir = path.join(tmpRoot, 'no-main');
  const nonRepoDir = path.join(tmpRoot, 'not-a-repo');
  const unbornDir = path.join(tmpRoot, 'unborn-staged');
  const customRemoteDir = path.join(tmpRoot, 'custom-upstream.git');
  const customSeedDir = path.join(tmpRoot, 'custom-seed');
  const customClientDir = path.join(tmpRoot, 'custom-client');

  mkdirSync(binDir, { recursive: true });
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(noMainDir, { recursive: true });
  mkdirSync(nonRepoDir, { recursive: true });
  mkdirSync(unbornDir, { recursive: true });
  mkdirSync(customSeedDir, { recursive: true });
  mkdirSync(customClientDir, { recursive: true });
  writeFileSync(logFile, '[]', 'utf8');

  const fakeGhPath = path.join(binDir, 'gh');
  const fakeGhScript = `#!${process.execPath}
const args = process.argv.slice(2);
const scenario = process.env.MOCK_GH_EDGE || 'pr-open';
if (args[0] === 'pr' && args[1] === 'view') {
  if (scenario === 'pr-merged-match') {
    process.stdout.write(JSON.stringify({
      state: 'MERGED',
      url: 'https://github.com/AndyAWD/demo/pull/1',
      number: 1,
      title: 'Merged PR',
      headRefOid: process.env.MOCK_PR_HEAD_OID || '',
    }));
    process.exit(0);
  }
  if (scenario === 'pr-merged-stale') {
    process.stdout.write(JSON.stringify({
      state: 'MERGED',
      url: 'https://github.com/AndyAWD/demo/pull/2',
      number: 2,
      title: 'Old Merged PR',
      headRefOid: '0000000000000000000000000000000000000000',
    }));
    process.exit(0);
  }
  if (scenario === 'not-found') {
    process.stderr.write('no pull requests found for branch "feature/x"\\n');
    process.exit(1);
  }
  if (scenario === 'not-auth') {
    process.stderr.write('To get started with GitHub CLI, please run:  gh auth login\\n');
    process.exit(1);
  }
  if (scenario === 'not-github') {
    process.stderr.write('none of the git remotes configured for this repository point to a known GitHub host\\n');
    process.exit(1);
  }
  if (scenario === 'repo-404') {
    process.stderr.write('HTTP 404: Not Found (https://api.github.com/repos/AndyAWD/private)\\n');
    process.exit(1);
  }
}
if (args[0] === 'release' && args[1] === 'view') {
  if (scenario === 'release-not-found') {
    process.stderr.write('release not found\\n');
    process.exit(1);
  }
  if (scenario === 'repo-404') {
    process.stderr.write('HTTP 404: Not Found (https://api.github.com/repos/AndyAWD/private)\\n');
    process.exit(1);
  }
}
process.stderr.write('unexpected mock call\\n');
process.exit(1);
`;
  writeFileSync(fakeGhPath, fakeGhScript, 'utf8');
  chmodSync(fakeGhPath, 0o755);

  const client = new McpTestClient(false, {
    PATH: `${binDir}:${process.env.PATH || ''}`,
    AGF_MOCK_GH_LOG: logFile,
  });

  try {
    await client.request('initialize', { protocolVersion: '2025-03-26', capabilities: {} });
    client.notify('notifications/initialized', {});

    // 0. Non-repo defaults
    const nonRepoStatus = await client.callTool('git_repo_status', { repoPath: nonRepoDir });
    assert.equal(nonRepoStatus.data.isRepo, false);
    assert.equal(nonRepoStatus.data.hasDefaultBranch, false);
    assert.equal(nonRepoStatus.data.hasHeadCommit, false);
    assert.equal(nonRepoStatus.data.hasUnresolvedConflicts, false);
    assert.equal(nonRepoStatus.data.inProgressOperation, null);

    // 1. Setup main repo
    execFileSync('git', ['init', '-b', 'main', repoDir], { encoding: 'utf8' });
    git(repoDir, ['config', 'user.name', 'Test User']);
    git(repoDir, ['config', 'user.email', 'test@example.com']);
    writeFileSync(path.join(repoDir, 'app.txt'), 'line1\n', 'utf8');
    git(repoDir, ['add', 'app.txt']);
    git(repoDir, ['commit', '-m', 'chore: init']);

    // 2. Fresh 0-commit branch (both at main tip and after main advances)
    git(repoDir, ['checkout', '-b', 'feature/empty-fresh']);
    let st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, false);
    assert.equal(st.data.aheadOfDefault, 0);
    assert.equal(st.data.behindDefault, 0);

    git(repoDir, ['checkout', 'main']);
    writeFileSync(path.join(repoDir, 'main-only.txt'), 'main advance\n', 'utf8');
    git(repoDir, ['add', 'main-only.txt']);
    git(repoDir, ['commit', '-m', 'chore: advance main']);

    git(repoDir, ['checkout', 'feature/empty-fresh']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, false, '0-commit branch behind main must not be marked merged');
    assert.equal(st.data.aheadOfDefault, 0);
    assert.equal(st.data.behindDefault, 1);

    // 2b. Fast-forwarding an empty branch onto main must not mark it as merged
    git(repoDir, ['merge', '--ff-only', 'main']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, false, 'empty branch synced via ff-only main must not be marked merged');
    assert.equal(st.data.aheadOfDefault, 0);
    assert.equal(st.data.behindDefault, 0);

    // 2c. Branch reset back to main after making commits must not be marked merged
    git(repoDir, ['checkout', '-b', 'feature/reset-back', 'main']);
    writeFileSync(path.join(repoDir, 'temp-reset.txt'), 'will reset\n', 'utf8');
    git(repoDir, ['add', 'temp-reset.txt']);
    git(repoDir, ['commit', '-m', 'feat: temp before reset']);
    git(repoDir, ['reset', '--hard', 'main']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, false, 'branch reset back to main must not be marked merged');

    // 3. Branch with only --allow-empty commit
    git(repoDir, ['checkout', '-b', 'feature/allow-empty', 'main']);
    git(repoDir, ['commit', '--allow-empty', '-m', 'chore: empty']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, false, 'allow-empty branch must not be marked merged');

    // 4. Real --no-ff merge
    git(repoDir, ['checkout', '-b', 'feature/noff', 'main']);
    writeFileSync(path.join(repoDir, 'noff.txt'), 'noff\n', 'utf8');
    git(repoDir, ['add', 'noff.txt']);
    git(repoDir, ['commit', '-m', 'feat: noff']);
    git(repoDir, ['checkout', 'main']);
    git(repoDir, ['merge', '--no-ff', 'feature/noff', '-m', 'Merge branch feature/noff']);
    git(repoDir, ['checkout', 'feature/noff']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, true);
    assert.equal(st.data.mergeDetectionMethod, 'ancestor');

    // 5. Real fast-forward merge (branch has commit reflog)
    git(repoDir, ['checkout', '-b', 'feature/ff', 'main']);
    writeFileSync(path.join(repoDir, 'ff.txt'), 'ff\n', 'utf8');
    git(repoDir, ['add', 'ff.txt']);
    git(repoDir, ['commit', '-m', 'feat: ff']);
    git(repoDir, ['checkout', 'main']);
    git(repoDir, ['merge', '--ff-only', 'feature/ff']);
    git(repoDir, ['checkout', 'feature/ff']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, true);
    assert.equal(st.data.mergeDetectionMethod, 'ancestor');

    // 6. Real --squash merge, then add unmerged commit on old branch
    git(repoDir, ['checkout', '-b', 'feature/squash', 'main']);
    writeFileSync(path.join(repoDir, 'squash.txt'), 'squash\n', 'utf8');
    git(repoDir, ['add', 'squash.txt']);
    git(repoDir, ['commit', '-m', 'feat: squash']);
    git(repoDir, ['checkout', 'main']);
    git(repoDir, ['merge', '--squash', 'feature/squash']);
    git(repoDir, ['commit', '-m', 'feat: squash (#1)']);
    git(repoDir, ['checkout', 'feature/squash']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, true);
    assert.equal(st.data.mergeDetectionMethod, 'squash-tree');

    writeFileSync(path.join(repoDir, 'squash-extra.txt'), 'new unmerged work\n', 'utf8');
    git(repoDir, ['add', 'squash-extra.txt']);
    git(repoDir, ['commit', '-m', 'feat: post-squash work']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.isMergedIntoDefault, false, 'post-squash new commit must not be marked merged');
    assert.ok(st.data.aheadOfDefault > 0);

    // 7. Missing main/master default branch -> git_init restores main
    execFileSync('git', ['init', '-b', 'trunk', noMainDir], { encoding: 'utf8' });
    git(noMainDir, ['config', 'user.name', 'Test User']);
    git(noMainDir, ['config', 'user.email', 'test@example.com']);
    writeFileSync(path.join(noMainDir, 'trunk.txt'), 'trunk\n', 'utf8');
    git(noMainDir, ['add', 'trunk.txt']);
    git(noMainDir, ['commit', '-m', 'chore: trunk init']);

    let noMainSt = await client.callTool('git_repo_status', { repoPath: noMainDir });
    assert.equal(noMainSt.data.hasDefaultBranch, false);
    const initMainRes = await client.callTool('git_init', { repoPath: noMainDir, defaultBranch: 'main' });
    assert.equal(initMainRes.data.success, true);
    noMainSt = await client.callTool('git_repo_status', { repoPath: noMainDir });
    assert.equal(noMainSt.data.hasDefaultBranch, true);
    assert.equal(noMainSt.data.hasLocalDefaultBranch, true);

    // 8. cherry-pick conflict & abort recovery
    git(repoDir, ['checkout', '-b', 'feature/cp-source', 'main']);
    writeFileSync(path.join(repoDir, 'app.txt'), 'from-cp\n', 'utf8');
    git(repoDir, ['add', 'app.txt']);
    git(repoDir, ['commit', '-m', 'feat: cp change']);
    const cpSha = git(repoDir, ['rev-parse', 'HEAD']);

    git(repoDir, ['checkout', '-b', 'feature/cp-target', 'main']);
    writeFileSync(path.join(repoDir, 'app.txt'), 'from-target\n', 'utf8');
    git(repoDir, ['add', 'app.txt']);
    git(repoDir, ['commit', '-m', 'feat: target change']);

    assert.throws(() => git(repoDir, ['cherry-pick', cpSha]));
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.hasConflict, true);
    assert.equal(st.data.inProgressOperation, 'cherry-pick');
    assert.equal(st.data.hasUnresolvedConflicts, true);
    assert.ok(st.data.conflictFiles.includes('app.txt'));

    const abortRes = await client.callTool('git_pull', { repoPath: repoDir, mode: 'abort' });
    assert.equal(abortRes.data.success, true);
    assert.equal(abortRes.data.action, 'cherry_pick_aborted');

    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.equal(st.data.hasConflict, false);
    assert.equal(st.data.hasUnresolvedConflicts, false);
    assert.equal(st.data.inProgressOperation, null);

    // 8b. conflictsWithDefault preflight check (without mutating index or creating index.lock)
    git(repoDir, ['checkout', 'main']);
    writeFileSync(path.join(repoDir, 'app.txt'), 'from-main-conflict\n', 'utf8');
    git(repoDir, ['add', 'app.txt']);
    git(repoDir, ['commit', '-m', 'feat: conflicting main change']);
    git(repoDir, ['checkout', 'feature/cp-target']);
    st = await client.callTool('git_repo_status', { repoPath: repoDir });
    assert.ok(st.data.aheadOfDefault > 0);
    assert.ok(st.data.behindDefault > 0);
    assert.equal(st.data.conflictsWithDefault, true);
    assert.equal(existsSync(path.join(repoDir, '.git', 'index.lock')), false);

    // 8c. Unborn HEAD on master with staged file: git_init switches to main without dropping index
    execFileSync('git', ['init', '-b', 'master', unbornDir], { encoding: 'utf8' });
    writeFileSync(path.join(unbornDir, 'staged.txt'), 'staged before init\n', 'utf8');
    git(unbornDir, ['add', 'staged.txt']);
    const unbornInitRes = await client.callTool('git_init', { repoPath: unbornDir, defaultBranch: 'main' });
    assert.equal(unbornInitRes.data.success, true);
    assert.equal(unbornInitRes.data.currentBranch, 'main');
    assert.equal(git(unbornDir, ['diff', '--cached', '--name-only']), 'staged.txt');

    // 8d. Custom remote name ("upstream") with only remote master (no local master, no remote HEAD symref)
    execFileSync('git', ['init', '--bare', customRemoteDir], { encoding: 'utf8' });
    execFileSync('git', ['init', '-b', 'master', customSeedDir], { encoding: 'utf8' });
    git(customSeedDir, ['config', 'user.name', 'Test User']);
    git(customSeedDir, ['config', 'user.email', 'test@example.com']);
    writeFileSync(path.join(customSeedDir, 'base.txt'), 'base\n', 'utf8');
    git(customSeedDir, ['add', 'base.txt']);
    git(customSeedDir, ['commit', '-m', 'chore: seed master']);
    git(customSeedDir, ['remote', 'add', 'upstream', customRemoteDir]);
    git(customSeedDir, ['push', 'upstream', 'master']);

    execFileSync('git', ['init', '-b', 'feature/custom', customClientDir], { encoding: 'utf8' });
    git(customClientDir, ['config', 'user.name', 'Test User']);
    git(customClientDir, ['config', 'user.email', 'test@example.com']);
    writeFileSync(path.join(customClientDir, 'local.txt'), 'local\n', 'utf8');
    git(customClientDir, ['add', 'local.txt']);
    git(customClientDir, ['commit', '-m', 'feat: local commit']);
    git(customClientDir, ['remote', 'add', 'upstream', customRemoteDir]);
    git(customClientDir, ['fetch', 'upstream']);

    const customSt = await client.callTool('git_repo_status', { repoPath: customClientDir });
    assert.equal(customSt.data.primaryRemote, 'upstream');
    assert.equal(customSt.data.defaultBranch, 'master');
    assert.equal(customSt.data.hasDefaultBranch, true);
    assert.equal(customSt.data.hasRemoteDefaultBranch, true);
    assert.equal(customSt.data.hasLocalDefaultBranch, false);
  } finally {
    await client.close();
  }

  // 9. gh_pr & gh_release view classification + headMatchesPr
  const headSha = git(repoDir, ['rev-parse', 'HEAD']);
  const ghCases = [
    { scenario: 'pr-merged-match', tool: 'gh_pr', expect: (d) => d.exists === true && d.headMatchesPr === true && d.pr.headRefOid === headSha },
    { scenario: 'pr-merged-stale', tool: 'gh_pr', expect: (d) => d.exists === true && d.headMatchesPr === false },
    { scenario: 'not-found', tool: 'gh_pr', expect: (d) => d.exists === false && d.reason === 'not_found' },
    { scenario: 'not-auth', tool: 'gh_pr', expect: (d) => d.exists === false && d.reason === 'not_authenticated' },
    { scenario: 'not-github', tool: 'gh_pr', expect: (d) => d.exists === false && d.reason === 'not_github_remote' },
    { scenario: 'repo-404', tool: 'gh_pr', expect: (d) => d.exists === false && d.reason === 'api_or_network_error' },
    { scenario: 'release-not-found', tool: 'gh_release', expect: (d) => d.exists === false && d.reason === 'not_found' },
    { scenario: 'repo-404', tool: 'gh_release', expect: (d) => d.exists === false && d.reason === 'api_or_network_error' },
  ];

  try {
    for (const tc of ghCases) {
      const c = new McpTestClient(false, {
        PATH: `${binDir}:${process.env.PATH || ''}`,
        MOCK_GH_EDGE: tc.scenario,
        MOCK_PR_HEAD_OID: headSha,
      });
      try {
        await c.request('initialize', { protocolVersion: '2025-03-26', capabilities: {} });
        c.notify('notifications/initialized', {});
        const res = await c.callTool(tc.tool, { repoPath: repoDir, action: 'view' });
        assert.equal(tc.expect(res.data), true, `Failed gh view case ${tc.scenario}: ${JSON.stringify(res.data)}`);
      } finally {
        await c.close();
      }
    }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
