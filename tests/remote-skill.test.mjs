import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildRemoteSkill } from '../scripts/build-remote-skill.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function runCli(scriptPath, args, input, options = {}) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: options.cwd || os.tmpdir(),
    encoding: 'utf8',
    input,
    env: options.env || process.env,
  });
  let parsed = null;
  if (res.stdout && res.stdout.trim().startsWith('{')) {
    parsed = JSON.parse(res.stdout);
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json: parsed };
}

function writeExecutableScript(filePath, jsBody) {
  writeFileSync(filePath, `#!${process.execPath}\n${jsBody}\n`, 'utf8');
  chmodSync(filePath, 0o755);
}

function createSystemGitPath(binDir) {
  const dirs = [binDir];
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const gitNames = process.platform === 'win32' ? ['git.exe', 'git.cmd', 'git'] : ['git'];
  for (const dir of pathDirs) {
    if (gitNames.some((name) => existsSync(path.join(dir, name)))) {
      if (!dirs.includes(dir)) dirs.push(dir);
      break;
    }
  }
  return dirs.join(path.delimiter);
}

function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  assert.ok(match, 'SKILL.md must start with YAML frontmatter');
  const raw = match[1];
  const nameMatch = /^name:\s*(.+)$/m.exec(raw);
  const name = nameMatch ? nameMatch[1].trim() : '';

  let description = '';
  const foldedMatch = /^description:\s*>-\r?\n((?:[ \t]+.+\r?\n?)+)/m.exec(raw);
  if (foldedMatch) {
    description = foldedMatch[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(' ');
  } else {
    const inlineMatch = /^description:\s*(.+)$/m.exec(raw);
    description = inlineMatch ? inlineMatch[1].trim().replace(/^["']|["']$/g, '') : '';
  }

  return { name, description };
}

function extractRelativeMarkdownLinks(markdown) {
  const links = [];
  const regex = /\[[^\]]*\]\((\.[^)#\s]+)\)/g;
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    links.push(match[1]);
  }
  return links;
}

test('buildRemoteSkill produces a self-contained single-script .js bundle synced with root templates', () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-remote-build-'));
  const outDir = path.join(tmpRoot, 'github-flow-docs-spec');
  try {
    const summary = buildRemoteSkill({ rootDir: ROOT_DIR, outDir });
    const templateFiles = readdirSync(path.join(ROOT_DIR, 'templates'))
      .filter((f) => f.endsWith('.md'))
      .sort();

    assert.equal(summary.fileCount, 12);
    assert.ok(summary.fileCount <= 100);
    assert.ok(summary.totalBytes <= 2 * 1024 * 1024);
    assert.ok(summary.skillBytes <= 24000);
    assert.ok(summary.skillLines <= 500);

    const expectedFiles = [
      'SKILL.md',
      'references/PULL_REQUEST_TEMPLATE.bilingual.md',
      'references/PULL_REQUEST_TEMPLATE.en.md',
      'references/PULL_REQUEST_TEMPLATE.md',
      'references/README.template.md',
      'references/README.zh-TW.template.md',
      'references/RELEASE.template.md',
      'references/github-plugin-bridge.md',
      'references/pr-spec.md',
      'references/readme-spec.md',
      'references/release-spec.md',
      'scripts/validate-docs.js',
    ];
    assert.deepEqual(summary.files, expectedFiles);
    assert.equal(summary.files.some((f) => f.endsWith('.mjs')), false);

    for (const tpl of templateFiles) {
      const src = readFileSync(path.join(ROOT_DIR, 'templates', tpl));
      const dst = readFileSync(path.join(outDir, 'references', tpl));
      assert.ok(src.equals(dst), `Template ${tpl} must match byte-for-byte in built bundle`);
    }

    const builtCli = readFileSync(path.join(outDir, 'scripts', 'validate-docs.js'), 'utf8');
    assert.doesNotMatch(builtCli, /__INLINED_DOCS_VALIDATORS__/);
    assert.doesNotMatch(builtCli, /^\s*(?:import|export)\s+/m);
    assert.doesNotMatch(builtCli, /\brequire\s*\(/);
    assert.ok(builtCli.replace(/\r\n/g, '\n').split('\n').length <= 800, 'built validate-docs.js must stay <= 800 lines');
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('built remote skill satisfies frontmatter, relative links, and plugin isolation rules', () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-remote-spec-'));
  const outDir = path.join(tmpRoot, 'github-flow-docs-spec');
  try {
    const summary = buildRemoteSkill({ rootDir: ROOT_DIR, outDir });

    const skillContent = readFileSync(path.join(outDir, 'SKILL.md'), 'utf8');
    const { name, description } = parseFrontmatter(skillContent);
    assert.equal(name, 'github-flow-docs-spec');
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(description.length > 0 && description.length <= 1024);

    for (const relPath of summary.files) {
      const fullPath = path.join(outDir, relPath);
      const content = readFileSync(fullPath, 'utf8');
      assert.doesNotMatch(content, /\.\.\/\.\.\/templates\//, `${relPath} must not reference ../../templates/`);
      assert.doesNotMatch(
        content,
        /antigravity-github-flow_git/,
        `${relPath} must not reference local MCP server namespace`
      );
      assert.doesNotMatch(content, /validate-docs\.mjs/, `${relPath} must reference validate-docs.js instead of .mjs`);

      if (relPath === 'SKILL.md' || relPath.startsWith('references/')) {
        const links = extractRelativeMarkdownLinks(content);
        for (const link of links) {
          const target = path.resolve(path.dirname(fullPath), link);
          assert.ok(
            existsSync(target) && target.startsWith(outDir + path.sep),
            `Broken or escaping link in ${relPath}: ${link}`
          );
        }
      }
    }

    assert.equal(
      existsSync(path.join(ROOT_DIR, 'skills', 'github-flow-docs-spec')),
      false,
      'remote skill must not be placed under skills/'
    );
    const pluginJson = readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8');
    assert.doesNotMatch(pluginJson, /remote-skill/, 'plugin.json must not register remote-skill/');
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('standalone validate-docs.js CLI works in both CJS and ESM directories for commit, pr, and release modes', () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-remote-cli-'));
  const outDir = path.join(tmpRoot, 'github-flow-docs-spec');
  const esmDir = path.join(tmpRoot, 'esm-host');
  try {
    buildRemoteSkill({ rootDir: ROOT_DIR, outDir });
    const cli = path.join(outDir, 'scripts', 'validate-docs.js');

    // --- ESM host ("type": "module") compatibility check ---
    mkdirSync(esmDir, { recursive: true });
    writeFileSync(path.join(esmDir, 'package.json'), JSON.stringify({ name: 'esm-host', type: 'module' }), 'utf8');
    const esmCli = path.join(esmDir, 'validate-docs.js');
    cpSync(cli, esmCli);
    const esmRes = runCli(
      esmCli,
      ['commit', '--text', 'feat(remote): 支援雙模執行\n\nGenerated-by: Google Antigravity'],
      undefined,
      { cwd: esmDir }
    );
    assert.equal(esmRes.status, 0);
    assert.equal(esmRes.json.valid, true);

    // --- commit mode (no package.json / CJS default) ---
    const validCommit = runCli(cli, ['commit'], 'feat(remote): 新增遠端規範技能\n\nGenerated-by: Gemini Neon (High)\n');
    assert.equal(validCommit.status, 0);
    assert.equal(validCommit.json.valid, true);
    assert.deepEqual(validCommit.json.issues, []);
    assert.deepEqual(validCommit.json.warnings, []);

    const validReleaseBump = runCli(cli, [
      'commit',
      '--text',
      'chore(release): bump version to v1.2.0\n\nGenerated-by: Google Antigravity',
    ]);
    assert.equal(validReleaseBump.status, 0);
    assert.equal(validReleaseBump.json.valid, true);
    assert.deepEqual(validReleaseBump.json.warnings, []);

    const badCommitMissingTrailer = runCli(cli, ['commit'], 'feat: 新增功能');
    assert.equal(badCommitMissingTrailer.status, 1);
    assert.equal(badCommitMissingTrailer.json.valid, false);
    assert.ok(badCommitMissingTrailer.json.issues.some((i) => i.includes('Generated-by')));

    const badCommitCoauthor = runCli(
      cli,
      ['commit'],
      'fix: 修正問題\n\nCo-authored-by: Google Antigravity\nGenerated-by: Google Antigravity'
    );
    assert.equal(badCommitCoauthor.status, 1);
    assert.ok(badCommitCoauthor.json.issues.some((i) => i.includes('Co-authored-by')));

    const badCommitType = runCli(cli, ['commit'], 'update: 更新內容\n\nGenerated-by: Google Antigravity');
    assert.equal(badCommitType.status, 1);
    assert.ok(badCommitType.json.issues.some((i) => i.includes('Conventional Commits')));

    const badCommitPlaceholder = runCli(
      cli,
      ['commit'],
      'docs: 補充說明\n\nGenerated-by: [目前模型名稱] ([思考等級])'
    );
    assert.equal(badCommitPlaceholder.status, 1);
    assert.ok(badCommitPlaceholder.json.issues.some((i) => i.includes('佔位符')));

    const badCommitAnglePlaceholder = runCli(
      cli,
      ['commit'],
      'docs: 補充說明\n\nGenerated-by: <模型名稱> (<思考等級>)'
    );
    assert.equal(badCommitAnglePlaceholder.status, 1);
    assert.ok(badCommitAnglePlaceholder.json.issues.some((i) => i.includes('佔位符')));

    const badCommitMidBodyTrailer = runCli(
      cli,
      ['commit'],
      'fix: 修正問題\n\nGenerated-by: Google Antigravity\n\n補充說明段落放在簽名之後'
    );
    assert.equal(badCommitMidBodyTrailer.status, 1);
    assert.ok(badCommitMidBodyTrailer.json.issues.some((i) => i.includes('Generated-by')));

    const englishCommitWarning = runCli(cli, ['commit'], 'fix(api): handle timeout\n\nGenerated-by: Google Antigravity');
    assert.equal(englishCommitWarning.status, 0);
    assert.equal(englishCommitWarning.json.valid, true);
    assert.ok(englishCommitWarning.json.warnings.some((w) => w.includes('繁體中文')));

    // --- pr mode ---
    const validZhPr = `## 修改目的

- 支援 Remote Agents 規範檢查

## 變更摘要

- 新增建置腳本與驗證 CLI

## 變更類型

- [x] 新功能 (Feature)
- [ ] 錯誤修正 (Bug Fix)

## 受影響元件

- [x] 技能定義 (Skills)

## 測試與驗證

- 測試步驟：
  1. 執行 npm test
- 驗證結果：
  - 全部通過

## 提交前檢查清單

- [x] 程式碼與提示詞已通過自我審查`;

    const zhPrRes = runCli(cli, ['pr', '--lang', 'auto'], validZhPr);
    assert.equal(zhPrRes.status, 0);
    assert.equal(zhPrRes.json.valid, true);
    assert.equal(zhPrRes.json.detectedLang, 'zh-TW');
    assert.deepEqual(zhPrRes.json.warnings, []);

    const templateCommentPr = validZhPr.replace('## 修改目的', '## 修改目的\n\n<!-- 請說明本次修改的背景原因 -->');
    const tplCommentRes = runCli(cli, ['pr', '--lang', 'zh-TW'], templateCommentPr);
    assert.equal(tplCommentRes.status, 1);
    assert.equal(tplCommentRes.json.valid, false);
    assert.ok(tplCommentRes.json.issues.some((i) => i.includes('殘留範本提示 HTML 註解')));

    const checklistCommentPr = validZhPr.replace('## 提交前檢查清單', '## 提交前檢查清單\n\n<!-- 提交 PR 前請逐項確認已完成 -->');
    const checklistCommentRes = runCli(cli, ['pr', '--lang', 'zh-TW'], checklistCommentPr);
    assert.equal(checklistCommentRes.status, 1);
    assert.equal(checklistCommentRes.json.valid, false);
    assert.ok(checklistCommentRes.json.issues.some((i) => i.includes('殘留範本提示 HTML 註解')));

    const customCommentPr = validZhPr.replace('## 修改目的', '## 修改目的\n\n<!-- 尚未刪除註解 -->');
    const customCommentRes = runCli(cli, ['pr', '--lang', 'zh-TW'], customCommentPr);
    assert.equal(customCommentRes.status, 0);
    assert.equal(customCommentRes.json.valid, true);
    assert.ok(customCommentRes.json.warnings.length > 0);

    const anglePlaceholderPr = validZhPr.replace('支援 Remote Agents 規範檢查', '支援 <PR 標題> 與 <owner>');
    const angleRes = runCli(cli, ['pr', '--lang', 'zh-TW'], anglePlaceholderPr);
    assert.equal(angleRes.status, 1);
    assert.ok(angleRes.json.issues.some((i) => i.includes('範本佔位符')));

    const codeSpanPlaceholderPr = validZhPr.replace('支援 Remote Agents 規範檢查', '支援 `<owner>/<repo>` 格式');
    const codeSpanRes = runCli(cli, ['pr', '--lang', 'zh-TW'], codeSpanPlaceholderPr);
    assert.equal(codeSpanRes.status, 0);
    assert.equal(codeSpanRes.json.valid, true);
    assert.deepEqual(codeSpanRes.json.warnings, []);

    const validEnPr = `## Purpose

- Add Remote Agents documentation spec

## Summary of Changes

- Extract shared validators and add build script

## Type of Change

- [x] Feature

## Affected Components

- [x] Skills

## Testing & Verification

- Verification Steps:
  1. Run npm test
- Results:
  - Passed

## Pre-submission Checklist

- [x] Code and prompts have undergone self-review`;

    const enPrRes = runCli(cli, ['pr', '--lang', 'auto'], validEnPr);
    assert.equal(enPrRes.status, 0);
    assert.equal(enPrRes.json.valid, true);
    assert.equal(enPrRes.json.detectedLang, 'en');

    const validBilingualPr = `## Purpose / 修改目的

<!-- English -->
- Add remote spec
<!-- 繁體中文 -->
- 新增遠端規範

## Summary of Changes / 變更摘要

- Add CLI / 新增驗證工具

## Type of Change / 變更類型

- [x] Feature / 新功能

## Affected Components / 受影響元件

- [x] Skills / 技能定義

## Testing & Verification / 測試與驗證

- Results / 驗證結果：Passed

## Pre-submission Checklist / 提交前檢查清單

- [x] Verified`;

    const biPrRes = runCli(cli, ['pr', '--lang', 'bilingual'], validBilingualPr);
    assert.equal(biPrRes.status, 0);
    assert.equal(biPrRes.json.valid, true);
    assert.equal(biPrRes.json.detectedLang, 'bilingual');
    assert.deepEqual(biPrRes.json.warnings, []);

    // HTML 註解內的 [x] 不應被誤判為已勾選
    const uncheckedPrWithComment = `## 修改目的
- 說明
## 變更摘要
- 摘要
## 變更類型
<!-- 請在符合的項目中將 [ ] 改為 [x] - [x] 範例 -->
- [ ] 新功能 (Feature)
## 受影響元件
- [ ] 技能定義 (Skills)
## 測試與驗證
- 無
## 提交前檢查清單
- [ ] 檢查`;

    const uncheckedRes = runCli(cli, ['pr', '--lang', 'zh-TW'], uncheckedPrWithComment);
    assert.equal(uncheckedRes.status, 1);
    assert.ok(uncheckedRes.json.issues.some((i) => i.includes('至少須勾選一項')));

    const emojiMissingPr = `## 修改目的\n- 🚀\n## 變更摘要\n- {{TODO}}\n## 變更類型\n- [x] 新功能`;
    const badPrRes = runCli(cli, ['pr', '--lang', 'zh-TW'], emojiMissingPr);
    assert.equal(badPrRes.status, 1);
    assert.ok(badPrRes.json.issues.some((i) => i.includes('Emoji')));
    assert.ok(badPrRes.json.issues.some((i) => i.includes('佔位符')));
    assert.ok(badPrRes.json.issues.some((i) => i.includes('受影響元件')));

    const emptySectionsPr = `## 修改目的

- 

## 變更摘要

- 

## 變更類型

- [x] 新功能 (Feature)

## 受影響元件

- [x] 技能定義 (Skills)

## 測試與驗證

- 無

## 提交前檢查清單

- [x] 檢查`;
    const emptySecRes = runCli(cli, ['pr', '--lang', 'zh-TW'], emptySectionsPr);
    assert.equal(emptySecRes.status, 1);
    assert.ok(emptySecRes.json.issues.some((i) => i.includes('修改目的') && i.includes('不可留空')));
    assert.ok(emptySecRes.json.issues.some((i) => i.includes('變更摘要') && i.includes('不可留空')));

    // --- release mode ---
    const validReleaseCompare = `### What's Changed

#### English

- **Feat:** Add self-contained remote documentation spec skill by @AndyAWD

#### 繁體中文

- **新功能:** 新增自包含遠端文件規範技能 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/compare/v0.1.0...v0.2.0`;

    const relCompareRes = runCli(cli, ['release'], validReleaseCompare);
    assert.equal(relCompareRes.status, 0);
    assert.equal(relCompareRes.json.valid, true);

    const validReleaseInitial = `### What's Changed

#### English

- **Feat:** Initialize project spec skill by @AndyAWD

#### 繁體中文

- **新功能:** 初始化專案規範技能 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/commits/v0.1.0`;

    const relInitRes = runCli(cli, ['release'], validReleaseInitial);
    assert.equal(relInitRes.status, 0);
    assert.equal(relInitRes.json.valid, true);

    const badRelease = `## What's Changed (English)

#### English

- **Feat:** \`abc1234\` Add skill 🚀 by @AndyAWD
- **Fix:** feat(remote): Duplicate prefix by @AndyAWD

---

#### 繁體中文

- **新功能:** {{PLACEHOLDER}} — @AndyAWD`;

    const badRelRes = runCli(cli, ['release'], badRelease);
    assert.equal(badRelRes.status, 1);
    assert.ok(badRelRes.json.issues.some((i) => i.includes("### What's Changed")));
    assert.ok(badRelRes.json.issues.some((i) => i.includes('---')));
    assert.ok(badRelRes.json.issues.some((i) => i.includes('裸 Commit SHA')));
    assert.ok(badRelRes.json.issues.some((i) => i.includes('慣例式前綴')));
    assert.ok(badRelRes.json.issues.some((i) => i.includes('by @帳號')));
    assert.ok(badRelRes.json.issues.some((i) => i.includes('Emoji')));
    assert.ok(badRelRes.json.issues.some((i) => i.includes('佔位符')));

    const asymmetricRelease = `### What's Changed

#### English

- **Feat:** Add first item by @AndyAWD
- **Fix:** Add second item by @AndyAWD

#### 繁體中文

- **新功能:** 僅有一項中文摘要 by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/compare/v0.1.0...v0.2.0`;
    const asymRes = runCli(cli, ['release'], asymmetricRelease);
    assert.equal(asymRes.status, 1);
    assert.ok(asymRes.json.issues.some((i) => i.includes('必須對稱')));

    const missingAuthorRelease = `### What's Changed

#### English

- **Feat:** Missing author attribution by @<GitHub帳號>

#### 繁體中文

- **新功能:** 缺少合法作者標註

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/compare/<owner>/repo...v1.0.1`;
    const missingAuthorRes = runCli(cli, ['release'], missingAuthorRelease);
    assert.equal(missingAuthorRes.status, 1);
    assert.ok(missingAuthorRes.json.issues.some((i) => i.includes('範本佔位符')));
    assert.ok(missingAuthorRes.json.issues.some((i) => i.includes('有效作者標註')));

    const mixedDashAndMissingRelease = `### What's Changed

#### English

- **Feat:** First item by @AndyAWD
- **Fix:** Second item by @AndyAWD

#### 繁體中文

- **新功能:** 第一項使用破折號 — @AndyAWD
- **修正:** 第二項缺少作者標註

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/compare/v1.0.0...v1.0.1`;
    const mixedRes = runCli(cli, ['release'], mixedDashAndMissingRelease);
    assert.equal(mixedRes.status, 1);
    assert.ok(mixedRes.json.issues.some((i) => i.includes('by @帳號')));
    assert.ok(mixedRes.json.issues.some((i) => i.includes('有效作者標註')));

    const codeSpanRelease = `### What's Changed

#### English

- **Fix:** Allow \`<owner>/<repo>\` inside inline code by @AndyAWD

#### 繁體中文

- **修正:** 允許行內程式碼出現 \`<owner>/<repo>\` by @AndyAWD

**Full Changelog**: https://github.com/AndyAWD/antigravity-github-flow/compare/v1.0.0...v1.0.1`;
    const codeSpanRelRes = runCli(cli, ['release'], codeSpanRelease);
    assert.equal(codeSpanRelRes.status, 0);
    assert.equal(codeSpanRelRes.json.valid, true);

    // --- leading --help / -h ---
    const helpRes = runCli(cli, ['--help'], '');
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /Usage:/);

    const shortHelpRes = runCli(cli, ['-h'], '');
    assert.equal(shortHelpRes.status, 0);
    assert.match(shortHelpRes.stdout, /Usage:/);

    // --- unbuilt source script guardrail ---
    const sourceCli = path.join(ROOT_DIR, 'remote-skill', 'github-flow-docs-spec', 'scripts', 'validate-docs.js');
    const unbuiltRes = runCli(sourceCli, ['commit'], 'feat: 測試未建置防呆\n\nGenerated-by: Google Antigravity');
    assert.equal(unbuiltRes.status, 1);
    assert.match(unbuiltRes.stderr, /npm run build:remote-skill/);
    assert.doesNotMatch(unbuiltRes.stderr, /ReferenceError/);

    // --- invalid mode ---
    const badMode = runCli(cli, ['unknown'], '');
    assert.equal(badMode.status, 1);
    assert.match(badMode.stderr, /Unsupported mode/);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('validate-docs.js preflight detects remote/local environments, 403 fallback, repo state, and never leaks tokens', () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-remote-preflight-'));
  const outDir = path.join(tmpRoot, 'github-flow-docs-spec');
  const binDir = path.join(tmpRoot, 'bin');
  const fakeOfficialGh = path.join(binDir, 'official-gh');
  const fakeProxy = path.join(binDir, 'agy-plugin-proxy');
  const fakeBareGh = path.join(binDir, 'gh');
  const missingOfficialGh = path.join(tmpRoot, 'nonexistent-official-gh');
  const repoDir = path.join(tmpRoot, 'repo');
  const leakedToken = 'secret_test_token_do_not_leak';

  mkdirSync(binDir, { recursive: true });
  mkdirSync(repoDir, { recursive: true });

  const mockGhBody = `
const args = process.argv.slice(2);
const scenario = process.env.MOCK_GH_SCENARIO || 'status-ok';
if (args[0] === 'auth' && args[1] === 'status') {
  if (scenario === 'status-ok') {
    process.stdout.write('github.com\\n  ✓ Logged in to github.com account AndyAWD (GH_TOKEN)\\n');
    process.exit(0);
  }
  if (scenario === 'status-403-api-ok') {
    process.stderr.write('HTTP 403: token is invalid\\n');
    process.exit(1);
  }
  process.stderr.write('You are not logged into any GitHub hosts.\\n');
  process.exit(1);
}
if (args[0] === 'api' && args[1] === 'user') {
  if (scenario === 'status-403-api-ok' || scenario === 'status-ok') {
    process.stdout.write('AndyAWD\\n');
    process.exit(0);
  }
  process.stderr.write('HTTP 401: Bad credentials\\n');
  process.exit(1);
}
process.exit(1);
`;

  try {
    buildRemoteSkill({ rootDir: ROOT_DIR, outDir });
    const cli = path.join(outDir, 'scripts', 'validate-docs.js');
    const safePath = createSystemGitPath(binDir);

    writeExecutableScript(fakeOfficialGh, mockGhBody);
    writeExecutableScript(fakeProxy, 'process.exit(0);');
    writeExecutableScript(fakeBareGh, mockGhBody);

    const baseEnv = {
      HOME: tmpRoot,
      PATH: safePath,
      GH_TOKEN: leakedToken,
      GITHUB_TOKEN: leakedToken,
    };

    // Scenario A: Remote Agent + official launcher + gh auth status OK
    const resA = runCli(cli, ['preflight'], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: fakeOfficialGh, MOCK_GH_SCENARIO: 'status-ok' },
    });
    assert.equal(resA.status, 0);
    assert.equal(resA.json.environment, 'remote-agent');
    assert.equal(resA.json.isRemoteAgent, true);
    assert.equal(resA.json.proxyDetected, true);
    assert.equal(resA.json.usingOfficialLauncher, true);
    assert.equal(resA.json.authenticated, true);
    assert.equal(resA.json.authMethod, 'gh-auth-status');
    assert.equal(resA.json.login, 'AndyAWD');
    assert.equal(resA.json.readyForGitHubWrites, true);
    assert.equal(resA.json.nextAction, 'ready');
    assert.equal(resA.stdout.includes(leakedToken), false);
    assert.equal(resA.stderr.includes(leakedToken), false);

    // Scenario B: Remote Agent + gh auth status returns HTTP 403, fallback to gh api user succeeds
    const resB = runCli(cli, ['preflight'], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: fakeOfficialGh, MOCK_GH_SCENARIO: 'status-403-api-ok' },
    });
    assert.equal(resB.status, 0);
    assert.equal(resB.json.authenticated, true);
    assert.equal(resB.json.authMethod, 'gh-api-user');
    assert.equal(resB.json.login, 'AndyAWD');
    assert.equal(resB.json.readyForGitHubWrites, true);
    assert.equal(resB.json.nextAction, 'ready');
    assert.equal(resB.stdout.includes(leakedToken), false);

    // Scenario C: Remote Agent + official launcher present but unauthenticated
    const resC = runCli(cli, ['preflight'], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: fakeOfficialGh, MOCK_GH_SCENARIO: 'unauth' },
    });
    assert.equal(resC.status, 0);
    assert.equal(resC.json.usingOfficialLauncher, true);
    assert.equal(resC.json.authenticated, false);
    assert.equal(resC.json.authMethod, 'none');
    assert.equal(resC.json.readyForGitHubWrites, false);
    assert.equal(resC.json.nextAction, 'connect-github-plugin');
    assert.equal(resC.stdout.includes(leakedToken), false);
    assert.equal(resC.stderr.includes(leakedToken), false);

    // Scenario D: Remote Agent (agy-plugin-proxy present) but official launcher missing, only bare gh on PATH
    const resD = runCli(cli, ['preflight'], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: missingOfficialGh, MOCK_GH_SCENARIO: 'status-ok' },
    });
    assert.equal(resD.status, 0);
    assert.equal(resD.json.environment, 'remote-agent');
    assert.equal(resD.json.proxyDetected, true);
    assert.equal(resD.json.usingOfficialLauncher, false);
    assert.equal(resD.json.ghInstalled, false);
    assert.equal(resD.json.readyForGitHubWrites, false);
    assert.equal(resD.json.nextAction, 'install-github-plugin');

    // Scenario E: Local (non-remote) environment
    const localBinDir = path.join(tmpRoot, 'local-bin');
    mkdirSync(localBinDir, { recursive: true });
    writeExecutableScript(path.join(localBinDir, 'gh'), mockGhBody);
    const localPath = createSystemGitPath(localBinDir);
    const resE = runCli(cli, ['preflight'], undefined, {
      env: {
        HOME: tmpRoot,
        PATH: localPath,
        AGF_REMOTE_GH_PATH: missingOfficialGh,
        MOCK_GH_SCENARIO: 'status-ok',
      },
    });
    assert.equal(resE.status, 0);
    assert.equal(resE.json.environment, 'local');
    assert.equal(resE.json.isRemoteAgent, false);
    assert.equal(resE.json.usingOfficialLauncher, false);
    assert.equal(resE.json.readyForGitHubWrites, true);
    assert.equal(resE.json.nextAction, 'ready-local');
    assert.match(resE.json.localHint, /antigravity-github-flow/);

    // Scenario F: --repo inspection on main vs feature branch, dirty state, token sanitization, and git identity
    execFileSync('git', ['init', '-b', 'main', repoDir], { encoding: 'utf8' });
    execFileSync(
      'git',
      ['-C', repoDir, 'remote', 'add', 'origin', 'https://x-access-token:ghs_super_secret@github.com/AndyAWD/demo.git'],
      { encoding: 'utf8' }
    );

    const repoNoIdRes = runCli(cli, ['preflight', '--repo', repoDir], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: fakeOfficialGh, MOCK_GH_SCENARIO: 'status-ok' },
    });
    assert.equal(repoNoIdRes.status, 0);
    assert.equal(repoNoIdRes.json.repo.isRepo, true);
    assert.equal(repoNoIdRes.json.repo.currentBranch, 'main');
    assert.equal(repoNoIdRes.json.repo.isProtectedBranch, true);
    assert.equal(repoNoIdRes.json.repo.gitIdentityConfigured, false);
    assert.equal(repoNoIdRes.json.repo.originUrl, 'https://github.com/AndyAWD/demo.git');
    assert.equal(repoNoIdRes.stdout.includes('ghs_super_secret'), false);
    assert.equal(repoNoIdRes.stderr.includes('ghs_super_secret'), false);
    assert.match(repoNoIdRes.json.repo.identityNote, /user\.name/);

    // Unauthenticated remote agent should NOT emit identityNote
    const repoUnauthRes = runCli(cli, ['preflight', '--repo', repoDir], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: fakeOfficialGh, MOCK_GH_SCENARIO: 'unauth' },
    });
    assert.equal(repoUnauthRes.status, 0);
    assert.equal(repoUnauthRes.json.authenticated, false);
    assert.equal(repoUnauthRes.json.repo.identityNote, undefined);

    execFileSync('git', ['-C', repoDir, 'config', 'user.name', 'Test User'], { encoding: 'utf8' });
    execFileSync('git', ['-C', repoDir, 'config', 'user.email', 'test@example.com'], { encoding: 'utf8' });
    writeFileSync(path.join(repoDir, 'README.md'), '# Demo\n', 'utf8');
    execFileSync('git', ['-C', repoDir, 'add', 'README.md'], { encoding: 'utf8' });
    execFileSync('git', ['-C', repoDir, 'commit', '-m', 'chore: init'], { encoding: 'utf8' });
    execFileSync('git', ['-C', repoDir, 'checkout', '-b', 'feature/test'], { encoding: 'utf8' });
    writeFileSync(path.join(repoDir, 'README.md'), '# Dirty\n', 'utf8');

    const repoFeatureRes = runCli(cli, ['preflight', '--repo', repoDir], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: fakeOfficialGh, MOCK_GH_SCENARIO: 'status-ok' },
    });
    assert.equal(repoFeatureRes.status, 0);
    assert.equal(repoFeatureRes.json.repo.currentBranch, 'feature/test');
    assert.equal(repoFeatureRes.json.repo.isProtectedBranch, false);
    assert.equal(repoFeatureRes.json.repo.hasTrackedChanges, true);
    assert.equal(repoFeatureRes.json.repo.gitIdentityConfigured, true);
    assert.equal(repoFeatureRes.json.repo.originUrl, 'https://github.com/AndyAWD/demo.git');

    // Invalid --repo path exits 1
    const badRepoRes = runCli(cli, ['preflight', '--repo', path.join(tmpRoot, 'does-not-exist')], undefined, {
      env: { ...baseEnv, AGF_REMOTE_GH_PATH: fakeOfficialGh },
    });
    assert.equal(badRepoRes.status, 1);
    assert.match(badRepoRes.stderr, /Invalid --repo path/);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
