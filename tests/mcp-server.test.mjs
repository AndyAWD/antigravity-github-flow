import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = path.resolve(__dirname, '../scripts/mcp/server.mjs');

class McpTestClient {
  constructor(useContentLength = false) {
    this.useContentLength = useContentLength;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.proc = spawn(process.execPath, [SERVER_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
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
