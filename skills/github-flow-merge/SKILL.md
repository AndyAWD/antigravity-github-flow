---
name: github-flow-merge
description: 依照 GitHub Flow 規則執行分支合併至 main 主分支。當使用者輸入 /github-flow-merge 時觸發。
---

# 分支合併（GitHub Flow Merge）

透過 `antigravity-github-flow_git` MCP 伺服器，依照 GitHub Flow 規範將工作分支安全合併至 `main` 主分支。

## 什麼時候觸發此技能？

1. 當使用者輸入 `/github-flow-merge`。
2. 當使用者要求「合併分支」、「把分支合併到 main」時。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟（`檢查工作區與遠端狀態`、`確認合併方式`、`執行合併或發起 PR`、`清理分支並完成收尾`），於第一步平行設為 `in_progress`。
- **略過處理**：若選擇建立 Pull Request，步驟 4（清理分支）必須標記為 `skipped`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行的實作步驟（一次探索 → 確認合併方式 → 連續執行）

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入工作區根目錄絕對路徑 `repoPath`。

### 第一步：一次探索（狀態檢查與遠端同步）

1. 平行或依序呼叫 `git_repo_status(repoPath)` 與 `git_fetch(repoPath)`（若已有遠端）。
2. **防越界檢查**：若 `hasTrackedChanges === true`：
   - **必須立即中止流程**，明確提示：「偵測到工作區尚有已追蹤檔案之未提交變更。合併前工作區必須保持乾淨，避免切換分支或合併時發生檔案衝突。請先使用 `/github-flow-commit` 完成正規提交流程後再執行合併。」
   - 嚴禁詢問代為提交或執行原生 `git add`/`git commit`。（未追蹤檔案不阻擋合併。）
3. 若目前已在 `main` 或 `master` 分支：提示使用者先切換至欲合併的工作分支後結束。

### 第二步：確認合併方式（`ask_question`）

> **同回合強制呼叫護欄（防停等）**：輸出前置表格／說明文字的**同一個回覆回合（Same Turn）內，必須立即附上 `ask_question` 工具呼叫**；嚴禁只輸出文字就結束回合等待使用者輸入「繼續」，亦嚴禁以純文字編號選項取代 `ask_question` 工具呼叫（若需更新 `update_steps` 可於同回合平行送出）。

- **若 `remotes.length === 0`（純本地儲存庫）**：不提供 GitHub Pull Request 選項，直接以 `ask_question` 確認是否在本地將目前分支合併至 `main` 主分支或取消操作：
  ```json
  {"questions":[{"question":"目前為純本地工作分支（無遠端儲存庫），請問是否直接在本地端合併至 main 主分支？","options":["直接在本地端將目前分支合併至 main 主分支","取消操作"],"is_multi_select":false}]}
  ```
- **若 `remotes.length > 0`（已設定遠端儲存庫）**：
  ```json
  {"questions":[{"question":"目前在工作分支，請問您希望如何進行合併？","options":["透過 GitHub 建立 Pull Request 進行審查與線上合併","直接在本地端將目前分支合併至 main 主分支"],"is_multi_select":false}]}
  ```

- **若選擇建立 Pull Request**：
  1. 讀取並執行 `github-flow-github-pr` 技能。
  2. **嚴格流程防護**：發起 PR 後，線上審查合併前**絕對禁止刪除遠端或本地來源分支**，直接結束流程。

- **若選擇本地合併**：
  1. 呼叫 `git_merge(repoPath, action: "merge-to-default", sourceBranch: currentBranch)`（會自動切至 `main`/`master`、若有 upstream 先 `ff-only` 拉取，再執行 `git merge --no-ff`）。
  2. **若回傳 `MERGE_CONFLICT`**：
     - 單純衝突由 AI 編輯排解 `conflictFiles` 後，**直接呼叫 `git_commit(repoPath, message: "Merge branch '<原始工作分支>' into main", files: conflictFiles)`** 完成合併提交（**嚴格禁止執行原生 `git commit` 或 `git add -A`**）。
     - 複雜衝突則保留衝突狀態並向使用者說明衝突檔案。
  3. **合併順利完成後（分支清理確認）**：在回報合併結果的**同一個回覆回合（Same Turn）**內，立即呼叫 `ask_question`（`is_multi_select: true`）詢問是否刪除剛才合併的原始分支（嚴禁只輸出文字選項等待「繼續」）：
     ```json
     {"questions":[{"question":"分支已成功合併至主分支，請問是否一併清理剛才合併的原始分支？","options":["刪除本地分支","刪除遠端分支","保留分支，不刪除"],"is_multi_select":true}]}
     ```
     - `刪除本地分支` → 呼叫 `git_merge(repoPath, action: "delete-local-branch", sourceBranch: <原始分支>)`
     - `刪除遠端分支` → 呼叫 `git_push(repoPath, deleteRemoteBranch: <原始分支>)`
     - `保留分支，不刪除` → 保持現狀。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**：衝突排解後之合併提交必須由 MCP `git_commit` 執行。
2. **嚴格禁止在非乾淨工作區執行分支切換或合併**。
3. **嚴格禁止無差別全量暫存（`git add -A`）**。
