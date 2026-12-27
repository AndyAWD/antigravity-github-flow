---
name: github-flow-commit
description: "依照慣例式提交（Conventional Commits）v1.0.0 規範自動產生 git commit。分析目前工作區變更，若包含多個獨立任務會自動拆分成多個 commit。整合 GitHub Flow 分支策略。所有 commit 必須透過 MCP 工具 git_commit 提交並附帶 AI 產生者簽名 Generated-by: [目前模型名稱] ([思考等級])（未註明時預設 Generated-by: Google Antigravity）。當使用者輸入 /github-flow-commit 或提及「幫我 commit」、「整理提交」等字眼時觸發。"
---

# 慣例式提交與 GitHub Flow 規範

依照慣例式提交（Conventional Commits）v1.0.0 規範產生提交訊息，並透過 `antigravity-github-flow_git` MCP 伺服器完成分支防護與精準分組提交。

## 什麼是慣例式提交規範？

1. 提交訊息整體結構：
   ```text
   <type>[optional scope]: <description>

   [optional body]

   [optional footer(s)]
   ```
   - 標題行包含類型（type）、範圍（scope）與描述（description），與主體（body）間留一行空白行，主體與結尾（footer）間留一行空白行。
2. 類型（全部小寫）：`feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`build`、`ci`、`chore`、`revert`（body 註明 `This reverts commit <hash>.`）。
3. 範圍（可選）：英文小寫括號，如 `feat(auth):`。
4. 描述（Description）：緊接冒號與一個半形空白之後，**必須使用繁體中文撰寫**，標題行總長度建議不超過 72 字元。
5. 主體（Body）：可選，使用繁體中文說明變更原因與具體行為。
6. 重大變更（Breaking Changes）：於 type/scope 後加 `!`（如 `feat!:`），或在 footer 標註 `BREAKING CHANGE: <繁體中文描述>`。
7. AI 產生者簽名（Trailer）：
   ```text
   Generated-by: [目前模型名稱] ([思考等級])
   ```
   未註明時預設 `Generated-by: Google Antigravity`。

## 觸發規則

一旦本技能被載入即視為觸發，強制忽略後續字面比對，直接進入階段一。
常見觸發情境：
1. 當使用者輸入 `/github-flow-commit`。
2. 當使用者提及「幫我 commit」、「幫我提交」、「整理提交」、「拆 commit」時。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟：
  1. `探索分支與工作區變更`
  2. `確認分支與檔案處置`
  3. `依慣例式規範分組提交`
  4. `檢查結果並完成收尾`
  於第一步工具呼叫時平行設為 `in_progress`；若無須確認（無未追蹤檔案且已在工作分支），可將第 2 步標為 `skipped`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文回報進度。

## 執行流程（一次探索 → 一次確認 → 一次連續執行）

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入工作區根目錄絕對路徑作為 `repoPath`。

### 階段一：一次唯讀探索（平行呼叫）

1. 平行呼叫以下三個唯讀 MCP 工具：
   - `git_repo_status`（確認當前分支、是否為 `main`/`master`、未追蹤數量）
   - `git_inspect_untracked`（取得未追蹤檔案群組分類與預覽）
   - `git_analyze_changes`（取得已暫存與未暫存 diff、近期提交與分支列表）
2. 若存在未追蹤檔案：
   - **必須**使用 `read_file` 實際檢視每一個文字未追蹤檔案內容（大型或二進位檔案依檔名、目錄與大小說明），整理各檔案的分類與功能摘要供階段二呈現與提問。

### 階段二：同回合輸出表格並一次合併確認（`ask_question`）

> **同回合強制呼叫護欄（防停等）**：輸出前置表格／說明文字的**同一個回覆回合（Same Turn）內，必須立即附上 `ask_question` 工具呼叫**；嚴禁只輸出表格或文字就結束回合等待使用者輸入「繼續」，亦嚴禁以純文字編號選項取代 `ask_question` 工具呼叫（若需更新 `update_steps` 可於同回合平行送出）。

1. **若存在未追蹤檔案**：在**同一個回覆回合（Same Turn）**內先輸出可點擊的 Markdown 表格（`[相對路徑](file:///完整絕對路徑)` | `類型` | `功能說明`），並**立即平行呼叫 `ask_question` 工具**，嚴禁輸出表格後就結束回合等待使用者輸入「繼續」。
2. 將本次需要使用者決策的項目**合併在同一次 `ask_question` 的 `questions` 陣列中**（僅納入實際需要確認的題目；若皆無需確認則直接進入階段三）：
   - **題目 A（僅當當前在 `main` 或 `master` 分支且 `hasHeadCommit === true` 時加入；若 `!hasHeadCommit` 尚無初始提交，必須直接在 `main` 主分支建立初始提交以確立主幹，跳過題目 A）**：
     - `question`: `"目前在 main 主分支上，請問您希望如何處理這次的提交？"`
     - `options`: `["從 main 切出新分支進行提交（如 feature/*, fix/* 等）", "直接提交到 main 主分支", "取消目前操作"]`
     - `is_multi_select`: `false`
   - **題目 B（僅當存在多個未追蹤檔案時加入）**：
     - `question`: `"偵測到以下未追蹤檔案並已完成功能分析。請選擇要加入版本控制的檔案："`
     - `options`: 嚴格採用 **`[簡稱分類] 相對路徑 - 簡短功能說明`**（嚴禁在選項內重複路徑、包含 `file:///` 超連結或「將...加入版本控制」贅字）。
     - `is_multi_select`: `true`
   - **題目 C（當存在多個未追蹤檔案時一併加入，避免第二輪追問）**：
     - `question`: `"若有未勾選加入版本控制的檔案，請問希望如何處置？"`
     - `options`: `["暫不加入版本控制（保留在工作區但不追蹤）", "加入 .gitignore 忽略這些檔案", "丟棄這些檔案（自工作區刪除）"]`
     - `is_multi_select`: `false`
   - **若僅有單一未追蹤檔案**：改以單選題呈現 `[類別] 相對路徑` 與功能摘要，選項為 `["加入版本控制（納入本次提交）", "暫不加入版本控制（保留在工作區但不追蹤）", "加入 .gitignore 忽略此檔案", "丟棄此檔案（自工作區刪除）"]`。

標準 `ask_question` 參數結構範例（嚴禁字面照抄 `<...>` 佔位符，請動態填入真實項目）：

```json
{"questions":[{"question":"偵測到以下未追蹤檔案並已完成功能分析。請選擇要加入版本控制的檔案：","options":["[<分類>] <相對路徑1> - <簡短功能說明1>","[<分類>] <相對路徑2> - <簡短功能說明2>"],"is_multi_select":true},{"question":"若有未勾選加入版本控制的檔案，請問希望如何處置？","options":["暫不加入版本控制（保留在工作區但不追蹤）","加入 .gitignore 忽略這些檔案","丟棄這些檔案（自工作區刪除）"],"is_multi_select":false}]}
```

> **注意**：若使用者選擇「從 main 切出新分支」，先依變更類型推斷建議分支名（如 `feature/<slug>` 或 `fix/<slug>`），必要時僅確認分支名後立即進入階段三。

### 階段三：一次連續執行（無中斷完成）

1. **分支防護**：若在主分支且選擇切分支或直接提交，呼叫 `git_branch_guard(repoPath, kind, name)`。
2. **處置未追蹤檔案**：
   - 未勾選且選擇忽略者：更新專案根目錄 `.gitignore`。
   - 未勾選且選擇丟棄者：刪除該檔案。
   - 未勾選且選擇保留者：維持未追蹤，不納入提交。
3. **分組並連續提交**：
   - 依 `git_analyze_changes` 的 diff 與本次核准納入的未追蹤檔案，拆分為邏輯獨立的任務群組，決定每組的 `type`、`scope`、繁體中文 `description`/`body` 與 `Generated-by` 簽名。
   - 對每組任務**直接呼叫 `git_commit(repoPath, message, files)`**（傳入該組相對路徑陣列 `files`）。`git_commit` 會自動以 `git commit --only`（含對新檔的 `git add -N`）精準提交該組檔案並保留使用者其他已暫存檔案，無須執行 `git reset` 或手動 `git add`。
4. **收尾**：更新 `update_steps` 全部為 `done`，向使用者總結每個提交的 Hash、訊息與檔案清單。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**：所有提交必須統一呼叫 MCP 工具 `git_commit` 執行。
2. **嚴格禁止使用非規範簽名或個人信箱**：必須為 `Generated-by: [目前模型名稱] ([思考等級])`（預設 `Generated-by: Google Antigravity`）。
3. **嚴格禁止未經檢視與確認直接提交未追蹤新檔案**，亦嚴禁無差別執行 `git add -A`。
4. **嚴格禁止輸出表格或文字選項後結束回合而不呼叫 `ask_question`**：需要確認時必須在同一個回覆回合送出 `ask_question`。
