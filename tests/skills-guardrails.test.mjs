import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { GH_TOOLS } from '../scripts/mcp/gh-tools.mjs';
import { GIT_TOOLS } from '../scripts/mcp/git-tools.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SKILLS_DIR = path.join(ROOT_DIR, 'skills');

const ASK_QUESTION_SKILLS = [
  'github-flow-auto-next',
  'github-flow-commit',
  'github-flow-github-pr',
  'github-flow-github-release',
  'github-flow-merge',
  'github-flow-pull',
  'github-flow-tag',
  'github-flow-version',
];

function readSkill(name) {
  return readFileSync(path.join(SKILLS_DIR, name, 'SKILL.md'), 'utf8');
}

function extractJsonBlocks(markdown) {
  const blocks = [];
  const regex = /```json\r?\n([\s\S]*?)```/g;
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}

test('ask_question skills and git-runner enforce same-turn calling and prohibit text-only stalls', () => {
  for (const skill of ASK_QUESTION_SKILLS) {
    const content = readSkill(skill);
    assert.match(content, /同一個回覆回合/, `${skill} must require same-turn ask_question invocation`);
    assert.match(
      content,
      /嚴禁.{0,40}(?:結束回合|停等)|等待.{0,15}繼續/,
      `${skill} must prohibit ending the turn before calling ask_question`
    );
    assert.match(
      content,
      /純文字/,
      `${skill} must prohibit substituting plain-text options for ask_question`
    );
  }

  const autoNext = readSkill('github-flow-auto-next');
  assert.match(autoNext, /禁止過渡宣告停等/);

  const agentContent = readFileSync(path.join(ROOT_DIR, 'agents', 'git-runner.md'), 'utf8');
  assert.match(agentContent, /同一個回覆回合/);
  assert.match(agentContent, /繼續/);
});

test('all skills use valid ask_question JSON schema without deprecated or hardcoded fields', () => {
  const allSkillDirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);

  for (const skill of allSkillDirs) {
    const content = readSkill(skill);
    assert.doesNotMatch(content, /toolSummary|toolAction/, `${skill} must not contain deprecated toolSummary/toolAction`);
    assert.doesNotMatch(content, /\(Recommended\)/, `${skill} must not hardcode (Recommended)`);
  }

  for (const skill of ASK_QUESTION_SKILLS) {
    const content = readSkill(skill);
    const jsonBlocks = extractJsonBlocks(content);
    assert.ok(jsonBlocks.length > 0, `${skill} must provide at least one ask_question JSON example`);

    let hasValidAskQuestionSchema = false;
    for (const block of jsonBlocks) {
      const parsed = JSON.parse(block);
      if (Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        for (const q of parsed.questions) {
          assert.equal(typeof q.question, 'string');
          assert.ok(q.question.trim().length > 0);
          assert.ok(Array.isArray(q.options) && q.options.length >= 2);
          for (const opt of q.options) {
            assert.equal(typeof opt, 'string');
            assert.ok(opt.trim().length > 0);
          }
          assert.equal(typeof q.is_multi_select, 'boolean');
        }
        hasValidAskQuestionSchema = true;
      }
    }
    assert.ok(hasValidAskQuestionSchema, `${skill} must include a valid questions/options/is_multi_select schema`);
  }
});

test('github-flow-commit keeps untracked Markdown table in stage 2 alongside ask_question', () => {
  const commitSkill = readSkill('github-flow-commit');
  const stage1Idx = commitSkill.indexOf('### 階段一');
  const stage2Idx = commitSkill.indexOf('### 階段二');
  const stage3Idx = commitSkill.indexOf('### 階段三');

  assert.ok(stage1Idx !== -1 && stage2Idx !== -1 && stage3Idx !== -1);
  const stage1Body = commitSkill.slice(stage1Idx, stage2Idx);
  const stage2Body = commitSkill.slice(stage2Idx, stage3Idx);

  assert.doesNotMatch(stage1Body, /Markdown 表格/);
  assert.match(stage2Body, /Markdown 表格/);
  assert.match(stage2Body, /ask_question/);
});

test('template-referencing skills resolve plugin templates via ../../templates/', () => {
  const releaseSkill = readSkill('github-flow-github-release');
  assert.match(releaseSkill, /\.\.\/\.\.\/templates\/RELEASE\.template\.md/);

  const prSkill = readSkill('github-flow-github-pr');
  assert.match(prSkill, /\.\.\/\.\.\/templates\/PULL_REQUEST_TEMPLATE\.md/);
  assert.match(prSkill, /\.\.\/\.\.\/templates\/PULL_REQUEST_TEMPLATE\.en\.md/);
  assert.match(prSkill, /\.\.\/\.\.\/templates\/PULL_REQUEST_TEMPLATE\.bilingual\.md/);

  const readmeSkill = readSkill('github-flow-sync-readme');
  assert.match(readmeSkill, /\.\.\/\.\.\/templates\/README\.template\.md/);
  assert.match(readmeSkill, /\.\.\/\.\.\/templates\/README\.zh-TW\.template\.md/);
});

test('plugin complies with Antigravity agent tools, native hooks.json discovery, and 64-char MCP tool limit', () => {
  const agentContent = readFileSync(path.join(ROOT_DIR, 'agents', 'git-runner.md'), 'utf8');
  const deprecatedTools = ['view_file', 'write_to_file', 'replace_file_content', 'grep_search', 'find_by_name', 'list_dir'];
  for (const toolName of deprecatedTools) {
    assert.doesNotMatch(
      agentContent,
      new RegExp(`\\b${toolName}\\b`),
      `git-runner.md must not reference deprecated tool name: ${toolName}`
    );
  }

  const readmeSkill = readSkill('github-flow-sync-readme');
  assert.match(readmeSkill, /\bhooks\.json\b/, 'github-flow-sync-readme must cover root hooks.json for native plugins');

  const pluginJson = JSON.parse(readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8'));
  const mcpConfig = JSON.parse(readFileSync(path.join(ROOT_DIR, 'mcp_config.json'), 'utf8'));
  const serverKeys = Object.keys(mcpConfig.mcpServers || {});
  assert.equal(serverKeys.length, 1);
  const prefix = `mcp_${pluginJson.name}_${serverKeys[0]}_`;

  for (const tool of [...GIT_TOOLS, ...GH_TOOLS]) {
    const fullName = `${prefix}${tool.definition.name}`;
    assert.ok(fullName.length <= 64, `MCP tool name exceeds 64 chars (${fullName.length}): ${fullName}`);
  }
});

test('github-flow-auto-next covers full state-machine guards and required tool parameters', () => {
  const autoNext = readSkill('github-flow-auto-next');
  const requiredTokens = [
    '!isRepo',
    '!hasHeadCommit',
    '!hasDefaultBranch',
    'aheadOfDefault',
    'headIsTagged',
    'gh_release',
    'headMatchesPr',
    'sourceBranch',
    'git_branch_guard',
  ];
  for (const token of requiredTokens) {
    assert.ok(autoNext.includes(token), `github-flow-auto-next/SKILL.md must include: ${token}`);
  }
});
