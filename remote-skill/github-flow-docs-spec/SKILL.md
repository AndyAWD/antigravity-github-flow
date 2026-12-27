---
name: github-flow-docs-spec
description: >-
  為 Google Antigravity Remote Agents 與無本地模型脈絡協定（Model Context Protocol）伺服器環境提供版本控制文件規範、官方 GitHub 外掛預檢與協作橋接，以及零相依自我檢核工具。涵蓋慣例式提交（Conventional Commits）v1.0.0 繁體中文訊息與 Generated-by 簽名、GitHub 拉取請求（Pull Request）多語系範本、雙語發布說明（Release Notes）7 條格式護欄、雙語 README 同步規範，以及官方 gh 寫入確認與 GraphQL 403 REST 降級。撰寫、審閱、驗證或透過官方 GitHub 外掛發布 Commit、Push、Pull Request、Release Notes 或 README 時觸發；不適用於與版本控制無關的一般程式碼實作。
---

# GitHub Flow 版本控制文件規範與官方 GitHub 外掛協作（Remote Agents 專用）

本技能專為 Google Antigravity Remote Agents 及未掛載本地 `stdio` 伺服器的環境設計，負責**版本控制文件格式把關、自我驗證與官方 `github` 外掛安全銜接**。

## 工具中立與環境原則

1. **不依賴本地模型脈絡協定伺服器**：完全自包含，在 Remote Agents 優先銜接官方 `github` 外掛啟動器（`/opt/antigravity/bin/gh`）與 `git`；非 Remote 環境則建議優先改用本機 `antigravity-github-flow` 外掛。
2. **雙軌降級（未安裝／未連線）**：若官方 `github` 外掛未安裝或未連線帳號，引導使用者前往 **Plugins → GitHub** 啟用並連線（嚴禁要求貼 Token 或執行 `gh auth login`），同時詢問是否先輸出通過格式驗證的 Markdown 內容供手動貼上。
3. **維持單一主幹安全紀律**：採用 GitHub Flow 單一 `main` 主幹模型（不建立 `release/*` 分支）；建立提交時先檢視變更並依邏輯分組，指定檔案路徑提交，避免無差別 `git add -A`。

## 按需載入路由表

依當下任務類型讀取對應參考文件與同層範本，無須一次讀完所有檔案：

| 任務類型 | 規範文件 | 範本檔案 | 預檢／自我驗證命令 |
| :--- | :--- | :--- | :--- |
| 官方 GitHub 外掛預檢與協作 | [github-plugin-bridge.md](./references/github-plugin-bridge.md) | 無 | `node scripts/validate-docs.js preflight --repo <path>` |
| Commit 訊息 | 本頁「Commit 訊息規範」 | 無 | `node scripts/validate-docs.js commit` |
| Pull Request 說明 | [pr-spec.md](./references/pr-spec.md) | [繁中](./references/PULL_REQUEST_TEMPLATE.md) / [英文](./references/PULL_REQUEST_TEMPLATE.en.md) / [雙語](./references/PULL_REQUEST_TEMPLATE.bilingual.md) | `node scripts/validate-docs.js pr` |
| Release Notes | [release-spec.md](./references/release-spec.md) | [RELEASE.template.md](./references/RELEASE.template.md) | `node scripts/validate-docs.js release` |
| 雙語 README | [readme-spec.md](./references/readme-spec.md) | [英文](./references/README.template.md) / [繁中](./references/README.zh-TW.template.md) | 人工核對雙語對稱與 9 大章節 |

## 官方 GitHub 外掛前置檢查與寫入閘門

涵蓋 **Commit、Push、Pull Request（create／edit）與 Release（create／edit）** 的所有操作，一律遵循四步閘門：

1. **前置檢查**：執行 `node scripts/validate-docs.js preflight --repo <工作區根目錄>`。若 `readyForGitHubWrites === false`，依 [github-plugin-bridge.md](./references/github-plugin-bridge.md) 走雙軌降級。
2. **格式驗證**：執行 `node scripts/validate-docs.js <commit|pr|release>`，必須回傳 `valid: true`（結束碼 `0`）。
3. **預覽與確認**：呈現完整內容（目標分支／標籤、標題、內文、預計執行指令），取得使用者明確確認後再寫入。
4. **安全寫入與回報**：呼叫官方 `gh` 或 `git` 寫入（遇 GraphQL `HTTP 403` 時依橋接規範改用 REST `gh api -X POST`／`PATCH`），完成後回報 Commit Hash 或 GitHub URL。

**純指令備援**：若環境無 Node.js 18+ 或腳本無法執行，改直接執行 `gh auth status`（遇 `HTTP 403` 或 `"token is invalid"` 改跑 `gh api user --jq .login`），並依各規範文件人工核對檢查清單。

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
   - **嚴格禁止**殘留佔位符（例如 `<模型名稱>`、`<目前模型名稱>`、`<思考等級>`、`[目前模型名稱]`、`[思考等級]`、`{{...}}`）。
8. **邏輯拆分與精準暫存**：若工作區包含多個彼此獨立的任務，應拆分為多筆獨立提交，逐組指定檔案路徑加入並提交，保留使用者其他未相關之變更。

## 共用語言與風格規範

- **繁體中文（台灣慣用詞彙）**：使用軟體、程式、資料、檔案、網路、伺服器、資料庫、函式、參數、變數、元件、設定、執行、建置；避免中國大陸用語（如软件、程序、数据、服务器）。
- **專有名詞首次出現**：具通行中文譯名時採「中文譯名（英文完整原文）」格式，後續僅使用中文譯名；官方產品名稱、函式庫名稱與程式碼識別字保留原文。
- **純文字專業風格**：Pull Request 與 Release Notes **嚴格禁止任何 Emoji 表情符號**，且必須清除所有 `{{...}}` 或 `<...>` 範本佔位符。

## 自我驗證指令

於**本技能資料夾路徑**下（或改用腳本完整路徑）執行零相依雙模腳本 `scripts/validate-docs.js`：

```bash
# 檢查 Remote Agents 環境、官方 gh 外掛登入狀態與工作區分支
node scripts/validate-docs.js preflight --repo .

# 驗證 Commit 訊息（亦可用 --file <path> 或從 stdin 傳入）
node scripts/validate-docs.js commit --text $'feat(docs): 新增遠端規範技能\n\nGenerated-by: Google Antigravity'

# 驗證 Pull Request 說明（--lang 支援 auto | zh-TW | en | bilingual）
node scripts/validate-docs.js pr --lang auto --file /tmp/pr-body.md

# 驗證 GitHub Release Notes
node scripts/validate-docs.js release --file /tmp/release-notes.md
```
