---
name: github-flow-github-pr
description: 專為 GitHub 拉取請求（Pull Request）設計的多語系說明自動生成技能。允許從任何非 main 分支發起到 main 主分支。發起前會自動偵測專案版號是否已依語意化版本（SemVer）更新，並將版號選擇與 PR 語言偏好合併為單次 ask_question 確認，支援直接透過 GitHub CLI 建立 PR。當使用者輸入 /github-flow-github-pr 或提及「發 PR」、「建立 PR」、「產生 PR 描述」時觸發。
---

# 建立拉取請求（Pull Request）

在 GitHub Flow 模式下，透過 `antigravity-github-flow_git` MCP 伺服器從當前工作分支發起 Pull Request 到 `main` 主分支，發起前自動檢查 SemVer 版號是否需要同步更新，並自動產生結構完整的說明。

## 什麼時候觸發此技能？

1. 當使用者輸入斜線指令（Slash Command）：`/github-flow-github-pr`。
2. 當使用者提及「發 PR」、「建立 Pull Request」、「產生 PR 內容」、「發起程式碼審查」等字眼。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟（`檢查分支與版號同步狀態`、`確認版號更新與 PR 語言偏好`、`分析變更並產出 PR 內容`、`建立 Pull Request 並收尾`），於第一步平行設為 `in_progress`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行的實作步驟（一次探索 → 一次合併確認 → 連續執行）

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入工作區根目錄絕對路徑 `repoPath`。

### 步驟 0–1：一次探索與發 PR 前版號偵測

1. 呼叫 `git_repo_status(repoPath)`、`git_fetch(repoPath)`（若有遠端）與 `gh_pr(repoPath, action: "auth-status")`。
2. **防越界檢查**：
   - 若 `hasTrackedChanges === true`：立即中止並提示先執行 `/github-flow-commit`（未追蹤檔案不阻擋）。
   - 若 `remotes.length === 0`：立即中止並提示先設定遠端儲存庫。
   - 若 `currentBranch` 為 `main` 或 `master`：立即中止並提示先切換至工作分支（嚴禁詢問代為建立分支或提交）。
3. **發 PR 前版號偵測（Pre-PR Version Guard）**：
   - 掃描工作區版號定義檔（`package.json`、`plugin.json`、`build.gradle`、`build.gradle.kts`、`pyproject.toml`、`Cargo.toml` 等）並讀取現行版號。
   - 檢查 `git diff --name-only origin/<defaultBranch>..HEAD`（無 remote 則 `git diff --name-only <defaultBranch>..HEAD`），判斷本分支是否已修改過版號定義檔，以及多檔版號是否一致。
   - 若專案存在版號定義檔，且「本分支尚未更新版號檔」或「多檔版號不一致」，讀取 `git log origin/<defaultBranch>..HEAD --oneline`，依 SemVer 2.0.0 規則（`BREAKING CHANGE`/`feat!:` → MAJOR；`feat:` → MINOR；`fix:`/`perf:`/`refactor:` → PATCH）推算候選新版號。

### 步驟 2：同回合一次合併確認（`ask_question`）

> **同回合強制呼叫護欄（防停等）**：輸出前置表格／說明文字的**同一個回覆回合（Same Turn）內，必須立即附上 `ask_question` 工具呼叫**；嚴禁只輸出文字／版本清單就結束回合等待使用者輸入「繼續」，亦嚴禁以純文字編號選項取代 `ask_question` 工具呼叫（若需更新 `update_steps` 可於同回合平行送出）。

將本次需要確認的題目**合併在同一次 `ask_question` 的 `questions` 陣列中**（不拆成兩輪詢問）：

- **題目 1（條件式 — 僅當存在版號檔且「尚未更新版號」或「多檔版號不一致」時納入）**：
  - 在**同一個回覆回合（Same Turn）**內簡短列出各版號檔現行版本並**立即呼叫 `ask_question` 工具**，嚴禁列出版本後就結束回合或以純文字選項取代 `ask_question`。
  - `question`：`本分支尚未更新版號（或各檔版號不一致），發起 PR 前是否先依語意化版本（SemVer）更新並提交版號？`
  - `options`：依當前基準版號與提交類型列出具體候選（建議版號放首位，例：`0.2.0（MINOR — 依 feat 提交推算）`、`0.1.1（PATCH）`、`1.0.0（MAJOR）`、若不一致另附 `僅對齊至目前最高版號 X.Y.Z`、`維持原版號不變更，直接發起 PR`）。
  - `is_multi_select`：`false`。
  - *（若本分支已更新版號且各檔一致，直接跳過本題，僅詢問下方語言偏好。）*
- **題目 2（必問）**：
  - `question`：`請選擇本次 Pull Request（拉取請求）要使用的語言：`
  - `options`：`["繁體中文", "英文", "中英雙語對照"]`
  - `is_multi_select`：`false`。

標準 `ask_question` 參數結構範例（嚴禁字面照抄 `<...>` 佔位符，僅於需要題目 1 時納入第一題）：

```json
{"questions":[{"question":"本分支尚未更新版號（或各檔版號不一致），發起 PR 前是否先依語意化版本（SemVer）更新並提交版號？","options":["<建議版號>（<層級>）","<次要候選版號>","維持原版號不變更，直接發起 PR"],"is_multi_select":false},{"question":"請選擇本次 Pull Request（拉取請求）要使用的語言：","options":["繁體中文","英文","中英雙語對照"],"is_multi_select":false}]}
```

> 僅當系統明確未提供 `ask_question` 工具時，才可降級為維持原版號不變更並預設使用繁體中文；只要 `ask_question` 工具可用，必須實際呼叫。

### 步驟 2.5：依確認執行版號更新與遠端推播

1. **若使用者於題目 1 選擇了新版號（或對齊版號）**：
   - 同步更新所有偵測到的專案版號定義檔（去除前導 `v` 寫入檔內）。
   - 透過 MCP 工具 `git_commit(repoPath, message: "chore(release): bump version to v<X.Y.Z>\n\nGenerated-by: [目前模型名稱] ([思考等級])", files: [<僅列入版號檔案>])` 精準提交。
2. **同步遠端推播**：
   - 若尚未推送或本地超前遠端（`!upstream || ahead > 0` 或剛建立升版號提交），呼叫 `git_push(repoPath, setUpstream: true)` 一次將工作分支推送至遠端。

### 步驟 3：分析變更與萃取核心資訊

透過 `run_command`（唯讀查詢）執行 `git log origin/<defaultBranch>..HEAD --oneline` 與 `git diff --stat origin/<defaultBranch>..HEAD`（及關鍵差異），萃取修改目的、變更摘要、變更類型與受影響元件。

### 步驟 4：依所選語言產出 PR 內容

**排版規範**：嚴格禁止在 PR 標題與內文中使用任何 Emoji 表情符號，維持純文字專業風格。請讀取外掛根目錄的對應範本（相對於本 `SKILL.md` 為 `../../templates/`，非目標專案工作區）：
- 繁體中文：參考 [PULL_REQUEST_TEMPLATE.md](../../templates/PULL_REQUEST_TEMPLATE.md)
- 英文：參考 [PULL_REQUEST_TEMPLATE.en.md](../../templates/PULL_REQUEST_TEMPLATE.en.md)
- 中英雙語對照：參考 [PULL_REQUEST_TEMPLATE.bilingual.md](../../templates/PULL_REQUEST_TEMPLATE.bilingual.md)

### 步驟 5：審閱確認與透過 `gh_pr` 建立或編輯

1. 將產出的 PR 標題與內文完整呈現於對話中供使用者審核。
2. 若使用者確認無誤且步驟 1 查得 `gh` 已登入（`authenticated === true`）：
   - **建立新 PR**：呼叫 `gh_pr(repoPath, action: "create", title: "<PR 標題>", body: "<PR 內文>", base: "<目標主分支>")`。
   - **更新既有 PR**：呼叫 `gh_pr(repoPath, action: "edit", pr: "<選填 PR 編號或 URL>", title: "<PR 標題>", body: "<PR 內文>", base: "<選填目標主分支>")`。
   - **禁止終端直呼 `gh`**：嚴禁透過 `run_command` 直接執行 `gh pr` 指令，避免沙盒環境下的 TLS 憑證驗證失敗。
3. 若未安裝或未登入 `gh`，輸出 Markdown 供使用者手動複製至 GitHub 網頁發起 PR。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**：即使執行步驟 2.5 之版號更新，亦必須透過 MCP `git_commit` 提交且僅限於版號定義檔。
2. **嚴格禁止跨技能越界代理**：工作區有未提交程式碼時必須中止並指引 `/github-flow-commit`。
