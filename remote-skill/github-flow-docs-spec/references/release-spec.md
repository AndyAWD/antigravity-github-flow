# GitHub Release Notes（雙語發布說明）規範

本文件規範建立或編輯 GitHub Release 時的比對區間計算、提交摘要改寫、雙語逐字鎖定骨架與 7 條格式護欄。

## 1. 比對區間計算（防範比對退化）

1. 從儲存庫遠端網址解析 `<owner>/<repo>`。
2. 確認 `HEAD` 是否已被標記本次目標標籤：
   - 若 `HEAD` **尚未**標記本次標籤：取最新標籤 `latestTag` 為 `previousTag`。
   - 若 `HEAD` **已經**標記本次標籤：改取 `HEAD^` 之前的標籤（`git describe --tags --abbrev=0 HEAD^`）作為 `previousTag`，避免出現 `v1.2.0...v1.2.0` 的空比對連結。
   - 若為**初始發布**（尚無先前標籤）：`previousTag` 為空，文末連結改為 `https://github.com/<owner>/<repo>/commits/<本次版本號>`。
3. 擷取提交清單：
   ```bash
   # 有 previousTag
   git log <previousTag>..HEAD --no-merges --format="%h|%s|%an"
   # 初始發布
   git log HEAD --no-merges --format="%h|%s|%an"
   ```

## 2. 8 類前綴中英對照表

| Commit 前綴 | 英文類別 | 繁體中文類別 |
| :--- | :--- | :--- |
| `feat:` | `Feat` | `新功能` |
| `fix:` | `Fix` | `修正` |
| `refactor:` | `Refactor` | `重構` |
| `perf:` | `Perf` | `效能` |
| `style:` | `Style` | `樣式` |
| `test:` | `Test` | `測試` |
| `docs:` | `Docs` | `文件` |
| `chore:` | `Chore` | `雜項` |

每筆提交皆須**摘要改寫**為清楚、人讀友善的英文與繁體中文句子，並附上作者 GitHub 帳號（`by @<username>`）。同類別多筆相關提交可適當條列或彙整。

## 3. 逐字鎖定範本骨架

完整範本請參考 [RELEASE.template.md](./RELEASE.template.md)。產出時必須符合以下結構：

```markdown
### What's Changed

#### English

- **Feat:** <英文功能摘要> by @<GitHub帳號>
- **Fix:** <英文修正摘要> by @<GitHub帳號>

#### 繁體中文

- **新功能:** <對應繁體中文功能摘要> by @<GitHub帳號>
- **修正:** <對應繁體中文修正摘要> by @<GitHub帳號>

**Full Changelog**: https://github.com/<owner>/<repo>/compare/<previousTag>...<本次版本號>
```

> 若為初始發布沒有 `previousTag`，最後一行改為 `**Full Changelog**: https://github.com/<owner>/<repo>/commits/<本次版本號>`。

## 4. 7 條嚴格格式護欄

1. **標題層級逐字鎖定**：必須使用 `### What's Changed`、`#### English`、`#### 繁體中文`（禁止改寫為 `## What's Changed (English)` 或 `## 變更內容（繁體中文）`，亦禁止插入 `---` 分隔線）。
2. **扁平清單格式**：一律使用 `- **<類別>:** <摘要> by @<GitHub帳號>`（禁止將 `**Feat:**` 或 `**新功能:**` 拆成獨立粗體段落）。
3. **移除裸 SHA 與原始前綴**：禁止保留裸 Commit SHA（如 `` `c62d6e9` ``）或原始慣例式提交前綴（如 `feat(scope):`）。
4. **統一作者標註**：英文與繁體中文段落一律使用 `by @<GitHub帳號>`（禁止改為 `— @<帳號>`）。
5. **嚴格禁止 Emoji**：全篇保持純文字專業風格，不得包含任何表情符號。
6. **僅留實際類別且雙語對稱**：只輸出本次發布實際包含的類別，且 `#### English` 與 `#### 繁體中文` 條目數量與語意必須對稱。
7. **必含比對連結**：文末必須包含 `**Full Changelog**: https://github.com/...`，且全篇不得殘留 `{{...}}` 或 `<...>` 佔位符。

## 5. 自我驗證與發布協作

1. **前置檢查**：先依 [github-plugin-bridge.md](./github-plugin-bridge.md) 執行 `node scripts/validate-docs.js preflight --repo <工作區根目錄>` 確認官方 `github` 外掛登入狀態（未就緒走雙軌降級）。
2. **格式驗證**：呈現或發布 Release 前，必須執行驗證腳本並確保 `valid: true`（結束碼 `0`）：
   ```bash
   node scripts/validate-docs.js release --file /tmp/release-notes.md
   ```
   唯有使用者明確要求非標準格式時，才可略過範本護欄。
3. **預覽確認與寫入**：向使用者完整呈現目標標籤、標題、雙語發布說明與預計指令，取得明確確認後才呼叫官方 `gh release create <tag> --title "<title>" --notes-file /tmp/release-notes.md`（編輯既有發布改用 `gh release edit <tag> --notes-file /tmp/release-notes.md`），完成後回報 Release 網址。
