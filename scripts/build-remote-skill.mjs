#!/usr/bin/env node
import { chmodSync, cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_FILES = 100;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_SKILL_BYTES = 24000;
const MAX_SKILL_LINES = 500;
const INLINE_MARKER = '/* __INLINED_DOCS_VALIDATORS__ */';
const FORBIDDEN_PATTERNS = [
  { pattern: '../../templates/', reason: '不得殘留跨目錄範本路徑 ../../templates/' },
  { pattern: 'antigravity-github-flow_git', reason: '不得引用本地 MCP 伺服器命名空間 antigravity-github-flow_git' },
];

function listFilesRecursive(dirPath, baseDir = dirPath) {
  const results = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(fullPath, baseDir));
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).split(path.sep).join('/');
      results.push({ relPath, fullPath, bytes: statSync(fullPath).size });
    }
  }
  return results.sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
}

function inlineValidators(cliTemplate, validatorsSource) {
  if (!cliTemplate.includes(INLINE_MARKER)) {
    throw new Error(`Missing inline marker "${INLINE_MARKER}" in validate-docs.js template.`);
  }
  if (/^\s*import\s+/m.test(validatorsSource)) {
    throw new Error('scripts/shared/docs-validators.mjs must remain dependency-free without top-level imports.');
  }
  const strippedValidators = validatorsSource
    .replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .trim();
  if (/^\s*export\s+/m.test(strippedValidators)) {
    throw new Error('Unexpected export statement left in docs-validators.mjs after stripping.');
  }
  return cliTemplate.replace(INLINE_MARKER, () => strippedValidators);
}

/**
 * 將 remote-skill 來源、根目錄 templates/*.md 與共用驗證器組裝成自包含的 Remote Agents 技能資料夾。
 */
export function buildRemoteSkill({ rootDir, outDir } = {}) {
  const resolvedRoot = rootDir
    ? path.resolve(rootDir)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const resolvedOut = outDir
    ? path.resolve(outDir)
    : path.join(resolvedRoot, 'dist', 'github-flow-docs-spec');

  const sourceSkillDir = path.join(resolvedRoot, 'remote-skill', 'github-flow-docs-spec');
  const sourceRefsDir = path.join(sourceSkillDir, 'references');
  const sourceTemplatesDir = path.join(resolvedRoot, 'templates');
  const sourceValidateCli = path.join(sourceSkillDir, 'scripts', 'validate-docs.js');
  const sourceValidators = path.join(resolvedRoot, 'scripts', 'shared', 'docs-validators.mjs');

  const outRefsDir = path.join(resolvedOut, 'references');
  const outScriptsDir = path.join(resolvedOut, 'scripts');

  rmSync(resolvedOut, { recursive: true, force: true });
  mkdirSync(outRefsDir, { recursive: true });
  mkdirSync(outScriptsDir, { recursive: true });

  cpSync(path.join(sourceSkillDir, 'SKILL.md'), path.join(resolvedOut, 'SKILL.md'));

  for (const entry of readdirSync(sourceRefsDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      cpSync(path.join(sourceRefsDir, entry.name), path.join(outRefsDir, entry.name));
    }
  }

  for (const entry of readdirSync(sourceTemplatesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) {
      cpSync(path.join(sourceTemplatesDir, entry.name), path.join(outRefsDir, entry.name));
    }
  }

  const cliTemplate = readFileSync(sourceValidateCli, 'utf8');
  const validatorsSource = readFileSync(sourceValidators, 'utf8');
  const bundledCli = inlineValidators(cliTemplate, validatorsSource);
  const outCliPath = path.join(outScriptsDir, 'validate-docs.js');
  writeFileSync(outCliPath, bundledCli, 'utf8');
  chmodSync(outCliPath, 0o755);

  const files = listFilesRecursive(resolvedOut);
  const fileCount = files.length;
  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);

  if (fileCount > MAX_FILES) {
    throw new Error(`Remote skill bundle exceeds max file count (${fileCount} > ${MAX_FILES}).`);
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    throw new Error(`Remote skill bundle exceeds 2 MiB limit (${totalBytes} > ${MAX_TOTAL_BYTES}).`);
  }

  const skillPath = path.join(resolvedOut, 'SKILL.md');
  const skillContent = readFileSync(skillPath, 'utf8');
  const skillBytes = Buffer.byteLength(skillContent, 'utf8');
  const skillLines = skillContent.replace(/\r\n/g, '\n').split('\n').length;

  if (skillBytes > MAX_SKILL_BYTES) {
    throw new Error(`SKILL.md exceeds preload byte limit (${skillBytes} > ${MAX_SKILL_BYTES}).`);
  }
  if (skillLines > MAX_SKILL_LINES) {
    throw new Error(`SKILL.md exceeds recommended line limit (${skillLines} > ${MAX_SKILL_LINES}).`);
  }

  for (const file of files) {
    if (file.relPath.endsWith('.mjs')) {
      throw new Error(`Bundle must not contain .mjs files for remote upload compatibility: ${file.relPath}`);
    }
    if (file.relPath.endsWith('.md') || file.relPath.endsWith('.js')) {
      const content = readFileSync(file.fullPath, 'utf8');
      for (const { pattern, reason } of FORBIDDEN_PATTERNS) {
        if (content.includes(pattern)) {
          throw new Error(`Forbidden reference in ${file.relPath}: ${reason}`);
        }
      }
    }
  }

  const builtCliContent = readFileSync(outCliPath, 'utf8');
  if (builtCliContent.includes(INLINE_MARKER)) {
    throw new Error('Built validate-docs.js still contains unresolved inline marker.');
  }
  if (/^\s*(?:import|export)\s+/m.test(builtCliContent) || /\brequire\s*\(/.test(builtCliContent)) {
    throw new Error('Built validate-docs.js must remain dual-mode compatible without static import/export/require.');
  }

  return {
    outDir: resolvedOut,
    fileCount,
    totalBytes,
    skillBytes,
    skillLines,
    files: files.map((f) => f.relPath),
  };
}

function parseCliOutDir(argv) {
  let outDir;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --out.');
      }
      outDir = argv[++i];
    } else if (arg === '-h' || arg === '--help') {
      process.stdout.write('Usage: node scripts/build-remote-skill.mjs [--out <dir>]\n');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return outDir;
}

function isDirectRun(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}

if (isDirectRun(import.meta.url)) {
  const outDir = parseCliOutDir(process.argv.slice(2));
  const summary = buildRemoteSkill({ outDir });
  process.stdout.write(
    `Built remote skill bundle:\n` +
      `  outDir:     ${summary.outDir}\n` +
      `  files:      ${summary.fileCount} / ${MAX_FILES}\n` +
      `  totalBytes: ${summary.totalBytes} / ${MAX_TOTAL_BYTES}\n` +
      `  SKILL.md:   ${summary.skillBytes} bytes, ${summary.skillLines} lines\n`
  );
}
