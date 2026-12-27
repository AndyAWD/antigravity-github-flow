---
name: github-flow-docs-spec
description: >-
  為 Google Antigravity Remote Agents 與無本地模型脈絡協定（Model Context Protocol）伺服器環境提供版本控制文件規範與自我檢核工具。涵蓋慣例式提交（Conventional Commits）v1.0.0 繁體中文訊息與 Generated-by 簽名、GitHub 拉取請求（Pull Request）多語系範本、雙語發布說明（Release Notes）7 條格式護欄與雙語 README 同步規範。撰寫、審閱或發布 Commit 訊息、Pull Request、Release Notes 或 README 時觸發；不適用於與版本控制文件無關的一般程式碼實作。
---

# GitHub Flow 版本控制文件規範（Remote Agents 專用）

本技能專為 Google Antigravity Remote Agents 及未掛載本地 `stdio` 伺服器的環境設計，僅規範**版本控制文件輸出格式與自我檢核**，確保在雲端產出的每份文件都符合專案標準。

## 工具中立與環境原則

1. **不依賴本地模型脈絡協定伺服器**：本技能完全自包含，直接依當前環境可用工具執行版本控制操作（例如終端 `git`、`gh` 命令列工具，或已授權的 GitHub Marketplace 外掛程式）。
2. **無權限時改輸出文本**：若當前環境沒有推送、建立拉取請求或發布 Release 的權限／登入狀態，直接輸出通過格式驗證的完整 Markdown 內容供使用者手動貼上。
3. **維持單一主幹安全紀律**：採用 GitHub Flow 單一 `main` 主幹模型（不建立 `release/*` 分支）；建立提交時先檢視變更並依邏輯分組，指定檔案路徑提交，避免無差別 `git add -A`。

## 按需載入路由表

依當下任務類型讀取對應參考文件與同層範本，無須一次讀完所有檔案：

| 任務類型 | 規範文件 | 範本檔案 | 自我驗證命令 |
| :--- | :--- | :--- | :--- |
| Commit 訊息 | 本頁「Commit 訊息規範」 | 無 | `node scripts/validate-docs.mjs commit` |
| Pull Request 說明 | [pr-spec.md](./references/pr-spec.md) | [繁中](./references/PULL_REQUEST_TEMPLATE.md) / [英文](./references/PULL_REQUEST_TEMPLATE.en.md) / [雙語](./references/PULL_REQUEST_TEMPLATE.bilingual.md) | `node scripts/validate-docs.mjs pr` |
| Release Notes | [release-spec.md](./references/release-spec.md) | [RELEASE.template.md](./references/RELEASE.template.md) | `node scripts/validate-docs.mjs release` |
| 雙語 README | [readme-spec.md](./references/readme-spec.md) | [英文](./references/README.template.md) / [繁中](./references/README.zh-TW.template.md) | 人工核對雙語對稱與 9 大章節 |

## Commit 訊息規範（高頻直接內嵌）

依照慣例式提交（Conventional Commits）v1.0.0 規範產生每一筆提交訊息：

1. **整體結構**：
   ```text
   <type>[optional scope][!]: <description>

   [optional body]

   Generated-by: <模型名稱> (<思考等級>)
   ```
   - 多行訊息第 2 行**必須為空行**，主體（Body）與結尾（Footer / Trailer）間亦須留一行空白行。
2. **類型（`type`，一律小寫）**：
   `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`revert`（`revert` 建議於 Body 註明 `This reverts commit <hash>.`）。
3. **範圍（`scope`，選填）**：英文小寫括號，例如 `feat(auth):`、`fix(api):`。
4. **描述（`description`）**：緊接冒號與一個半形空白後，**使用繁體中文撰寫**（台灣慣用詞彙），標題行建議不超過 72 字元。
   - **唯一英文例外**：版號更新提交維持 `chore(release): bump version to v<X.Y.Z>`。
5. **主體（`body`，選填）**：使用繁體中文說明變更原因與具體行為。
6. **重大變更（Breaking Changes）**：在 `type` / `scope` 後加 `!`（如 `feat!:`），或在結尾加上 `BREAKING CHANGE: <繁體中文描述>`。
7. **人工智慧產生者簽名（Trailer，必填）**：
   - 格式：`Generated-by: <目前模型名稱> (<思考等級>)`；若當前環境未提供模型名稱或思考等級，預設使用 `Generated-by: Google Antigravity`。
   - **嚴格禁止**使用 `Co-authored-by: Google Antigravity`。
   - **嚴格禁止**殘留佔位符（例如 `[目前模型名稱]`、`[思考等級]`、`{{...}}`）。
8. **邏輯拆分與精準暫存**：若工作區包含多個彼此獨立的任務，應拆分為多筆獨立提交，逐組指定檔案路徑加入並提交，保留使用者其他未相關之變更。

## 共用語言與風格規範

- **繁體中文（台灣慣用詞彙）**：使用軟體、程式、資料、檔案、網路、伺服器、資料庫、函式、參數、變數、元件、設定、執行、建置；避免中國大陸用語（如软件、程序、数据、服务器）。
- **專有名詞首次出現**：具通行中文譯名時採「中文譯名（英文完整原文）」格式，後續僅使用中文譯名；官方產品名稱、函式庫名稱與程式碼識別字保留原文。
- **純文字專業風格**：Pull Request 與 Release Notes **嚴格禁止任何 Emoji 表情符號**，且必須清除所有 `{{...}}` 或 `<...>` 範本佔位符。

## 自我驗證指令

在提交、建立拉取請求或發布 Release 前，於**本技能資料夾路徑**下（或改用腳本完整路徑）執行零相依 Node.js 驗證腳本。若回傳非零結束碼（`valid: false`），必須逐項依 JSON 內的 `issues` 修正後重驗通過，方可繼續：

```bash
# 驗證 Commit 訊息（亦可用 --file <path> 或從 stdin 傳入）
node scripts/validate-docs.mjs commit --text $'feat(docs): 新增遠端規範技能\n\nGenerated-by: Google Antigravity'

# 驗證 Pull Request 說明（--lang 支援 auto | zh-TW | en | bilingual）
node scripts/validate-docs.mjs pr --lang auto --file /tmp/pr-body.md

# 驗證 GitHub Release Notes
node scripts/validate-docs.mjs release --file /tmp/release-notes.md
```

驗證腳本會輸出 JSON（包含 `valid`、`issues`，以及 `commit` 的 `warnings` 或 `pr` 的 `detectedLang`）。若當前環境無 Node.js 18+，則改依各規範文件內的檢查清單逐項人工核對。
