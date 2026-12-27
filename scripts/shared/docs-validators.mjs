/**
 * 零相依版本控制文件格式驗證器（供 MCP 伺服器與 Remote Agents 技能共用）。
 */

function stripCodeSpans(text) {
  return text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]+`/g, '');
}

const RELEASE_AUTHOR_REGEX = /\sby\s+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?(?:\[bot\])?$/;
const RELEASE_PLACEHOLDER_REGEX = /<(?:簡明|對應|英文|繁體中文|摘要|GitHub帳號|帳號|類別|本次版本號|owner|repo|username|previousTag|currentTag|tag)[^>\n]*>/i;
const PR_PLACEHOLDER_REGEX = /<(?:PR\s*標題|標題|內文|分支|目標分支|working-branch|base-branch|owner|repo|TODO|placeholder)[^>\n]*>/i;
const PR_TEMPLATE_COMMENT_REGEX = /<!--\s*(?:請(?:說明|具體條列|在符合|標記|確認)|提交\s*PR\s*前請|Please\s+(?:describe|list|check|mark|confirm)|Describe\s+the\s+steps)/i;

/**
 * 驗證發布說明是否符合外掛標準雙語範本（RELEASE.template.md）。
 */
export function validateReleaseNotesFormat(notes) {
  const issues = [];
  const normalized = typeof notes === 'string' ? notes.replace(/\r\n/g, '\n').trim() : '';
  if (!normalized) {
    return { valid: false, issues: ['發布說明不可為空。'] };
  }

  const lines = normalized.split('\n');
  const mainHeadingIdx = lines.findIndex((line) => line.trim() === "### What's Changed");
  if (mainHeadingIdx === -1) {
    issues.push("缺少標準主標題行 `### What's Changed`（不可改寫為 `## What's Changed (English)` 等非標準標題）。");
  }

  const enIdx = lines.findIndex((line) => line.trim() === '#### English');
  if (enIdx === -1) {
    issues.push('缺少標準英文區塊標題行 `#### English`。');
  }

  const zhIdx = lines.findIndex((line) => line.trim() === '#### 繁體中文');
  if (zhIdx === -1) {
    issues.push('缺少標準繁體中文區塊標題行 `#### 繁體中文`。');
  }

  if (enIdx !== -1 && zhIdx !== -1 && zhIdx <= enIdx) {
    issues.push('`#### 繁體中文` 區塊必須位於 `#### English` 區塊之後。');
  }

  const changelogLine = lines.find((line) => /^\*\*Full Changelog\*\*: https:\/\/\S+$/.test(line.trim())) || '';
  if (
    /\{\{[A-Z0-9_]+\}\}/.test(normalized) ||
    RELEASE_PLACEHOLDER_REGEX.test(stripCodeSpans(normalized)) ||
    /<[^>\s]+>/.test(changelogLine)
  ) {
    issues.push('發布說明包含尚未替換的範本佔位符（例如 `{{...}}` 或 `<...>`）。');
  }

  if (/\p{Extended_Pictographic}/u.test(normalized)) {
    issues.push('發布說明嚴格禁止包含任何 Emoji 表情符號。');
  }

  const standaloneCategoryPattern =
    /^\*\*(Feat|Fix|Refactor|Perf|Style|Test|Docs|Chore|新功能|修正|重構|效能|樣式|測試|文件|雜項):\*\*$/;
  if (lines.some((line) => standaloneCategoryPattern.test(line.trim()))) {
    issues.push('禁止將類別拆成獨立粗體段落（例如單獨一行的 `**Feat:**`），須使用扁平清單 `- **類別:** 摘要 by @帳號`。');
  }

  if (lines.some((line) => line.trim() === '---')) {
    issues.push('標準範本中英文區塊之間不可插入 `---` 分隔線。');
  }

  const changelogIdx = lines.findIndex((line) => /^\*\*Full Changelog\*\*: https:\/\/\S+$/.test(line.trim()));
  if (changelogIdx === -1) {
    issues.push('文末缺少標準比對連結行 `**Full Changelog**: https://github.com/<owner>/<repo>/compare/...`（或初始版本 `/commits/...`）。');
  }

  const checkSectionBullets = (sectionLines, label, bulletRegex, itemPrefixRegex, disallowDashAuthor) => {
    const validItems = sectionLines.filter((line) => bulletRegex.test(line.trim()));
    if (validItems.length === 0) {
      issues.push(`${label} 區塊至少須包含一筆標準格式項目（\`- **類別:** 摘要 by @帳號\`）。`);
    }

    const bareShaBullet = /^-\s+`[0-9a-f]{7,40}`(?:\s|$)/i;
    const categoryShaBullet =
      /^-\s+\*\*(?:Feat|Fix|Refactor|Perf|Style|Test|Docs|Chore|新功能|修正|重構|效能|樣式|測試|文件|雜項):\*\*\s+`[0-9a-f]{7,40}`(?:\s|$)/i;
    if (sectionLines.some((line) => bareShaBullet.test(line.trim()) || categoryShaBullet.test(line.trim()))) {
      issues.push(`${label} 區塊禁止在項目開頭保留裸 Commit SHA（例如 \`c62d6e9\`），請改寫為人讀摘要。`);
    }

    if (sectionLines.some((line) => itemPrefixRegex.test(line.trim()))) {
      issues.push(`${label} 區塊禁止在類別標籤後重複原始慣例式前綴（例如 \`feat(scope):\`）。`);
    }

    if (disallowDashAuthor && sectionLines.some((line) => /\s—\s@[A-Za-z0-9-]+/.test(line))) {
      issues.push(`${label} 區塊作者標註須統一使用 \`by @帳號\`，禁止使用 \`— @帳號\`。`);
    }
    if (
      validItems.some(
        (line) => !RELEASE_AUTHOR_REGEX.test(line.trim()) && !(disallowDashAuthor && /\s—\s@[A-Za-z0-9-]+/.test(line))
      )
    ) {
      issues.push(`${label} 區塊每筆項目結尾皆須附有效作者標註（\`by @<GitHub帳號>\`）。`);
    }

    return validItems.length;
  };

  let enValidCount = 0;
  let zhValidCount = 0;

  if (enIdx !== -1) {
    const enEnd = zhIdx !== -1 && zhIdx > enIdx ? zhIdx : changelogIdx > enIdx ? changelogIdx : lines.length;
    const enLines = lines.slice(enIdx + 1, enEnd);
    enValidCount = checkSectionBullets(
      enLines,
      '#### English',
      /^- \*\*(Feat|Fix|Refactor|Perf|Style|Test|Docs|Chore):\*\* .+$/,
      /^- \*\*(Feat|Fix|Refactor|Perf|Style|Test|Docs|Chore):\*\* (feat|fix|refactor|perf|style|test|docs|chore)(\([^)]+\))?:/i,
      false
    );
  }

  if (zhIdx !== -1) {
    const zhEnd = changelogIdx > zhIdx ? changelogIdx : lines.length;
    const zhLines = lines.slice(zhIdx + 1, zhEnd);
    zhValidCount = checkSectionBullets(
      zhLines,
      '#### 繁體中文',
      /^- \*\*(新功能|修正|重構|效能|樣式|測試|文件|雜項):\*\* .+$/,
      /^- \*\*(新功能|修正|重構|效能|樣式|測試|文件|雜項):\*\* (feat|fix|refactor|perf|style|test|docs|chore)(\([^)]+\))?:/i,
      true
    );
  }

  if (enValidCount > 0 && zhValidCount > 0 && enValidCount !== zhValidCount) {
    issues.push(`#### English（${enValidCount} 筆）與 #### 繁體中文（${zhValidCount} 筆）條目數量必須對稱。`);
  }

  return { valid: issues.length === 0, issues };
}

const COMMIT_HEADER_REGEX =
  /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([a-z0-9][a-z0-9._/-]*\))?!?: (.+)$/;

/**
 * 驗證 Commit 訊息是否符合慣例式提交（Conventional Commits）v1.0.0 與專案簽名規範。
 */
export function validateCommitMessageFormat(message) {
  const issues = [];
  const warnings = [];
  const normalized = typeof message === 'string' ? message.replace(/\r\n/g, '\n').trim() : '';
  if (!normalized) {
    return { valid: false, issues: ['Commit 訊息不可為空。'], warnings };
  }

  const lines = normalized.split('\n');
  const header = lines[0];
  const headerMatch = COMMIT_HEADER_REGEX.exec(header);
  if (!headerMatch) {
    issues.push(
      '標題行未符合慣例式提交（Conventional Commits）v1.0.0 格式：`<type>[optional scope][!]: <description>`（type 須為小寫 feat/fix/docs/style/refactor/perf/test/build/ci/chore/revert，冒號後須有一個半形空白）。'
    );
  } else {
    const description = headerMatch[3].trim();
    if (!description) {
      issues.push('標題行描述不可為空。');
    } else {
      const isReleaseBump = /^chore\(release\):\s*bump version to v\S+/i.test(header);
      if (!isReleaseBump && !/\p{Script=Han}/u.test(description)) {
        warnings.push('標題行描述未包含中文字元；除版本更新提交（`chore(release): bump version to vX.Y.Z`）外，建議使用繁體中文撰寫。');
      }
    }
  }

  if (header.length > 72) {
    warnings.push(`標題行長度為 ${header.length} 字元，建議控制在 72 字元以內。`);
  }

  if (lines.length > 1 && lines[1].trim() !== '') {
    issues.push('多行 Commit 訊息的第 2 行必須為空行，用以分隔標題行與主體或結尾（Trailer）。');
  }

  if (/^[ \t]*Co-authored-by:\s*Google Antigravity\b/im.test(normalized)) {
    issues.push('嚴格禁止使用 `Co-authored-by: Google Antigravity`，請改用 `Generated-by:` Trailer。');
  }

  if (/\[目前模型名稱\]|\[思考等級\]|<(?:目前)?模型名稱>|<思考等級>|\{\{[A-Z0-9_]+\}\}/.test(normalized)) {
    issues.push('Commit 訊息包含尚未替換的佔位符（例如 `<模型名稱>`、`<思考等級>`、`[目前模型名稱]`、`[思考等級]` 或 `{{...}}`）。');
  }

  const paragraphs = normalized.split(/\n{2,}/);
  const lastParagraph = paragraphs.length >= 2 ? paragraphs[paragraphs.length - 1] : '';
  if (!/^Generated-by:\s+\S+/m.test(lastParagraph)) {
    issues.push('結尾區塊缺少符合規範的 `Generated-by: <模型名稱> (<思考等級>)` Trailer（未註明時預設 `Generated-by: Google Antigravity`）。');
  }

  return { valid: issues.length === 0, issues, warnings };
}

const PR_HEADINGS = {
  'zh-TW': [
    '## 修改目的',
    '## 變更摘要',
    '## 變更類型',
    '## 受影響元件',
    '## 測試與驗證',
    '## 提交前檢查清單',
  ],
  en: [
    '## Purpose',
    '## Summary of Changes',
    '## Type of Change',
    '## Affected Components',
    '## Testing & Verification',
    '## Pre-submission Checklist',
  ],
  bilingual: [
    '## Purpose / 修改目的',
    '## Summary of Changes / 變更摘要',
    '## Type of Change / 變更類型',
    '## Affected Components / 受影響元件',
    '## Testing & Verification / 測試與驗證',
    '## Pre-submission Checklist / 提交前檢查清單',
  ],
};

function detectPrLanguage(lines) {
  const trimmedSet = new Set(lines.map((l) => l.trim()));
  let bestLang = null;
  let bestScore = 0;

  for (const [candidate, headings] of Object.entries(PR_HEADINGS)) {
    const score = headings.filter((h) => trimmedSet.has(h)).length;
    if (score > bestScore) {
      bestScore = score;
      bestLang = candidate;
    }
  }

  return bestScore > 0 ? bestLang : null;
}

/**
 * 驗證 Pull Request 說明內文是否符合標準多語系範本與純文字規範。
 */
export function validatePrBodyFormat(body, lang = 'auto') {
  const issues = [];
  const warnings = [];
  const normalized = typeof body === 'string' ? body.replace(/\r\n/g, '\n').trim() : '';
  if (!normalized) {
    return { valid: false, detectedLang: null, issues: ['PR 內文不可為空。'], warnings };
  }

  const allowedLangs = new Set(['auto', 'zh-TW', 'en', 'bilingual']);
  if (!allowedLangs.has(lang)) {
    return {
      valid: false,
      detectedLang: null,
      issues: [`不支援的 PR 語系參數：${lang}（允許值：auto、zh-TW、en、bilingual）。`],
      warnings,
    };
  }

  if (/\p{Extended_Pictographic}/u.test(normalized)) {
    issues.push('PR 內文嚴格禁止包含任何 Emoji 表情符號。');
  }

  const withoutComments = normalized.replace(/<!--[\s\S]*?-->/g, '');
  if (/\{\{[A-Z0-9_]+\}\}/.test(normalized) || PR_PLACEHOLDER_REGEX.test(stripCodeSpans(withoutComments))) {
    issues.push('PR 內文包含尚未替換的範本佔位符（例如 `{{...}}` 或 `<...>`）。');
  }

  const htmlComments = stripCodeSpans(normalized).match(/<!--[\s\S]*?-->/g) || [];
  if (htmlComments.some((c) => PR_TEMPLATE_COMMENT_REGEX.test(c))) {
    issues.push('PR 內文殘留範本提示 HTML 註解，請清除後再送出。');
  } else if (htmlComments.some((c) => !/^<!--\s*(?:English|繁體中文)\s*-->$/.test(c.trim()))) {
    warnings.push('偵測到殘留 HTML 註解，建議確認是否需於送出 PR 前清除。');
  }

  const lines = withoutComments.split('\n');
  const detectedLang = lang === 'auto' ? detectPrLanguage(lines) : lang;

  if (!detectedLang) {
    issues.push('無法辨識 PR 範本語系，請確認包含標準 `## ` 區塊標題（繁體中文、英文或中英雙語對照）。');
    return { valid: false, detectedLang: null, issues, warnings };
  }

  const requiredHeadings = PR_HEADINGS[detectedLang];
  const headingPositions = [];
  for (const heading of requiredHeadings) {
    const idx = lines.findIndex((line) => line.trim() === heading);
    if (idx === -1) {
      issues.push(`缺少標準區塊標題 \`${heading}\`。`);
    } else {
      headingPositions.push({ heading, idx });
    }
  }

  for (let i = 1; i < headingPositions.length; i++) {
    if (headingPositions[i].idx <= headingPositions[i - 1].idx) {
      issues.push(`區塊順序錯誤：\`${headingPositions[i].heading}\` 必須位於 \`${headingPositions[i - 1].heading}\` 之後。`);
    }
  }

  for (const contentHeading of requiredHeadings.slice(0, 2)) {
    const contentIdx = lines.findIndex((line) => line.trim() === contentHeading);
    if (contentIdx === -1) continue;
    let contentEnd = lines.length;
    for (let i = contentIdx + 1; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i].trim())) {
        contentEnd = i;
        break;
      }
    }
    const sectionLines = lines.slice(contentIdx + 1, contentEnd);
    const hasMeaningfulContent = sectionLines.some(
      (line) => line.replace(/^\s*(?:[-*+]|\d+\.)\s*/, '').trim().length > 0
    );
    if (!hasMeaningfulContent) {
      issues.push(`\`${contentHeading}\` 區塊不可留空，請填寫具體說明內容。`);
    }
  }

  const typeHeading = requiredHeadings[2];
  const typeIdx = lines.findIndex((line) => line.trim() === typeHeading);
  if (typeIdx !== -1) {
    let typeEnd = lines.length;
    for (let i = typeIdx + 1; i < lines.length; i++) {
      if (/^##\s+/.test(lines[i].trim())) {
        typeEnd = i;
        break;
      }
    }
    const typeSection = lines.slice(typeIdx + 1, typeEnd).join('\n');
    if (!/^- \[[xX]\] /m.test(typeSection)) {
      issues.push(`\`${typeHeading}\` 區塊至少須勾選一項變更類型（將 \`- [ ]\` 改為 \`- [x]\`）。`);
    }
  }

  return { valid: issues.length === 0, detectedLang, issues, warnings };
}
