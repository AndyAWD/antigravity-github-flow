---
name: github-flow-github-release
description: 專為 GitHub Release 設計的雙語發布說明（Release Notes）生成技能。自動比對 Git 提交歷史，依照標準格式產生中英文雙語變更日誌（Changelog），並支援直接透過 GitHub CLI 建立 Release。當使用者輸入 /github-flow-github-release 或提及「產生 Release Notes」、「建立 Release」時觸發。
---

# 建立 GitHub Release

透過 `antigravity-github-flow_git` MCP 伺服器在 GitHub 上發布新版本，並自動彙整中英文雙語發布說明（Release Notes）。

## 什麼時候觸發此技能？

1. 當使用者輸入斜線指令（Slash Command）：`/github-flow-github-release`。
2. 當使用者提及「幫我建立 release」、「發布版本」、「產生 Release Notes」時。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟（`檢查狀態與確認版本標籤`、`擷取並分類提交歷史`、`產出雙語發布說明`、`確認並建立 GitHub Release`），於第一步平行設為 `in_progress`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行的實作步驟

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入工作區根目錄絕對路徑 `repoPath`。

### 步驟 0–1：一次探索與確認版本號

1. 呼叫 `git_fetch(repoPath)`（若有遠端）、`git_repo_status(repoPath)` 與 `gh_release(repoPath, action: "auth-status")`。
2. **防越界檢查**：若 `hasTrackedChanges === true`，立即中止並提示先使用 `/github-flow-commit` 完成提交流程（未追蹤檔案不阻擋）。
3. **防範比對退化機制**：`git_repo_status` 會回傳 `latestTag`、`headIsTagged` 與 `previousTag`（當 `HEAD` 已被標記本次標籤時，自動取 `HEAD^` 之前的標籤作為 `previousTag`）。
4. 若使用者未明確指定發布版本號，呼叫 `ask_question` 向使用者確認預計發布的版本號（可參考 `latestTag` 或 `package.json`/`plugin.json` 的 `version`）。

### 步驟 2：擷取與分類 Git 提交歷史

1. 從 `git_repo_status` 的 `originUrl` 解析 `<owner>/<repo>`。
2. 執行 `git log <previousTag>..HEAD --oneline`（或初始版本 `git log HEAD --oneline`）取得提交歷史，依慣例式提交歸類：
   - `feat:` → `**Feat:**` / `**新功能:**`
   - `fix:` → `**Fix:**` / `**修正:**`
   - `refactor:` → `**Refactor:**` / `**重構:**`
   - `perf:` → `**Perf:**` / `**效能:**`
   - `style:` → `**Style:**` / `**樣式:**`
   - `test:` → `**Test:**` / `**測試:**`
   - `docs:` → `**Docs:**` / `**文件:**`
   - `chore:` → `**Chore:**` / `**雜項:**`
   （僅列出本次發布實際包含的類別，並標註作者 GitHub 帳號或 Commit 作者名。）

### 步驟 3：產出雙語發布說明內容

**排版規範**：嚴格禁止在發布說明中使用任何 Emoji 表情符號，保持純文字專業風格。參考 `templates/RELEASE.template.md` 產出英文與繁體中文段落，文末附上：
- 若有前一個標籤：`**Full Changelog**: https://github.com/<owner>/<repo>/compare/<previousTag>...<本次版本號>`
- 若為初始發布：`**Full Changelog**: https://github.com/<owner>/<repo>/commits/<本次版本號>`

### 步驟 4：審閱確認與透過 `gh_release` 發布

1. 先將雙語發布說明呈現在對話中供使用者審閱。
2. 若使用者確認無誤且步驟 1 查得 `gh` 已登入（`authenticated === true`）：
   - 呼叫 `gh_release(repoPath, action: "create", tag: "<版本號>", title: "<版本號>", notes: "<發布說明內容>")`。
3. 若未安裝或未登入 `gh`，提供產出的 Markdown 文本供手動複製發布。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 或檔案暫存指令**。
2. **嚴格禁止跨技能越界代理**。
