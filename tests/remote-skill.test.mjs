import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildRemoteSkill } from '../scripts/build-remote-skill.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function runCli(scriptPath, args, input) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
    input,
  });
  let parsed = null;
  if (res.stdout && res.stdout.trim().startsWith('{')) {
    parsed = JSON.parse(res.stdout);
  }
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, json: parsed };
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

test('buildRemoteSkill produces a self-contained bundle synced with root templates', () => {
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
      'references/pr-spec.md',
      'references/readme-spec.md',
      'references/release-spec.md',
      'scripts/docs-validators.mjs',
      'scripts/validate-docs.mjs',
    ];
    assert.deepEqual(summary.files, expectedFiles);

    for (const tpl of templateFiles) {
      const src = readFileSync(path.join(ROOT_DIR, 'templates', tpl));
      const dst = readFileSync(path.join(outDir, 'references', tpl));
      assert.ok(src.equals(dst), `Template ${tpl} must match byte-for-byte in built bundle`);
    }

    const srcValidators = readFileSync(path.join(ROOT_DIR, 'scripts', 'shared', 'docs-validators.mjs'));
    const dstValidators = readFileSync(path.join(outDir, 'scripts', 'docs-validators.mjs'));
    assert.ok(srcValidators.equals(dstValidators), 'docs-validators.mjs must match byte-for-byte in built bundle');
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

test('standalone validate-docs.mjs CLI works from external cwd for commit, pr, and release modes', () => {
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'agf-remote-cli-'));
  const outDir = path.join(tmpRoot, 'github-flow-docs-spec');
  try {
    buildRemoteSkill({ rootDir: ROOT_DIR, outDir });
    const cli = path.join(outDir, 'scripts', 'validate-docs.mjs');

    // --- commit mode ---
    const validCommit = runCli(cli, ['commit'], 'feat(remote): 新增遠端規範技能\n\nGenerated-by: Gemini Neon (High)\n');
    assert.equal(validCommit.status, 0);
    assert.equal(validCommit.json.valid, true);
    assert.deepEqual(validCommit.json.issues, []);
    assert.deepEqual(validCommit.json.warnings, []);

    const validReleaseBump = runCli(
      cli,
      ['commit', '--text', 'chore(release): bump version to v1.2.0\n\nGenerated-by: Google Antigravity']
    );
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

- Add remote spec / 新增遠端規範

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

    // --- invalid mode ---
    const badMode = runCli(cli, ['unknown'], '');
    assert.equal(badMode.status, 1);
    assert.match(badMode.stderr, /Unsupported mode/);
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
});
