#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import {
  validateCommitMessageFormat,
  validatePrBodyFormat,
  validateReleaseNotesFormat,
} from './docs-validators.mjs';

const USAGE = `Usage:
  node scripts/validate-docs.mjs commit [--file <path> | --text <str>]
  node scripts/validate-docs.mjs pr [--lang auto|zh-TW|en|bilingual] [--file <path> | --text <str>]
  node scripts/validate-docs.mjs release [--file <path> | --text <str>]

If neither --file nor --text is provided, content is read from stdin.`;

function parseArgs(argv) {
  const mode = argv[0];
  let file = null;
  let text = null;
  let lang = 'auto';

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--file') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --file.');
      }
      file = argv[++i];
    } else if (arg === '--text') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --text.');
      }
      text = argv[++i];
    } else if (arg === '--lang') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --lang.');
      }
      lang = argv[++i];
    } else if (arg === '-h' || arg === '--help') {
      return { help: true };
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (file !== null && text !== null) {
    throw new Error('Specify at most one of --file or --text.');
  }

  return { help: false, mode, file, text, lang };
}

function readInput({ file, text }) {
  if (text !== null) return text;
  if (file !== null) return readFileSync(file, 'utf8');
  return readFileSync(0, 'utf8');
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err.message}\n\n${USAGE}\n`);
    process.exit(1);
  }

  if (parsed.help) {
    process.stdout.write(`${USAGE}\n`);
    process.exit(0);
  }

  const { mode, lang } = parsed;
  if (!['commit', 'pr', 'release'].includes(mode)) {
    process.stderr.write(`Unsupported mode: ${String(mode || '(none)')}\n\n${USAGE}\n`);
    process.exit(1);
  }

  if (mode !== 'pr' && lang !== 'auto') {
    process.stderr.write(`--lang is only supported in "pr" mode.\n\n${USAGE}\n`);
    process.exit(1);
  }

  let content;
  try {
    content = readInput(parsed);
  } catch (err) {
    process.stderr.write(`Failed to read input: ${err.message}\n`);
    process.exit(1);
  }

  let result;
  if (mode === 'commit') {
    result = validateCommitMessageFormat(content);
  } else if (mode === 'pr') {
    result = validatePrBodyFormat(content, lang);
  } else {
    result = validateReleaseNotesFormat(content);
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(result.valid ? 0 : 1);
}

main();
