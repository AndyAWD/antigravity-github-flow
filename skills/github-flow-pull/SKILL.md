---
name: github-flow-pull
description: 安全拉取遠端最新進度至當前工作分支。執行時強制先執行 fetch 更新全域狀態；若因衝突、分叉、工作區髒污等原因無法直接拉取，自動透過 ask_question 互動選單建議下一步解決方案。當使用者輸入 /github-flow-pull 或提及「幫我 pull」、「拉取程式碼」時觸發。
---

# 遠端拉取（Pull）

透過 `antigravity-github-flow_git` MCP 伺服器將遠端儲存庫的最新變更整合至當前本地工作分支，具備前置自動 fetch 機制與智慧錯誤診斷建議樹。

## 什麼時候觸發此技能？

1. 當使用者輸入 `/github-flow-pull`。
2. 當使用者提及「幫我 pull」、「從遠端拉取」、「更新最新程式碼」、「同步雲端進度」時。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 3～4 個簡短繁體中文步驟（`擷取遠端並診斷分支`、`確認整合方式`、`執行安全拉取`、`確認結果並收尾`），於第一步平行設為 `in_progress`；若無須確認可直接快轉，將第 2 步標為 `skipped`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行的實作步驟（一次探索 → 必要時一次確認 → 連續執行）

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入工作區根目錄絕對路徑 `repoPath`。

### 第一步：一次探索（前置 Fetch 與狀態診斷）

1. 呼叫 `git_fetch(repoPath)` 下載全域遠端狀態並快轉非當前分支。
2. 呼叫 `git_pull_status(repoPath)` 取得診斷結果（`status` 代碼）。

### 第二步：依診斷狀態處理

> **同回合強制呼叫護欄（防停等）**：遇到 `DIRTY_WORKTREE`、`DIVERGED`、`NO_UPSTREAM_*`、`DETACHED_HEAD` 或第三步 `CONFLICT` 時，在說明診斷狀態的**同一個回覆回合（Same Turn）內，必須立即附上 `ask_question` 工具呼叫**；嚴禁只輸出診斷文字或純文字編號清單就結束回合等待使用者輸入「繼續」（若需更新 `update_steps` 可於同回合平行送出）。

標準 `ask_question` 參數結構範例（嚴禁字面照抄 `<...>` 佔位符，亦嚴禁在選項加上 `1. ` 編號前綴）：

```json
{"questions":[{"question":"<依診斷狀態填入明確問題>","options":["<建議處理方式>","<替代處理方式>","取消操作"],"is_multi_select":false}]}
```

- **`BEHIND_CAN_FAST_FORWARD`**：直接呼叫 `git_pull(repoPath, mode: "ff-only")`，成功後回報更新摘要。
- **`CLEAN_UP_TO_DATE`**：告知使用者目前分支已是最新狀態，無需拉取。
- **`AHEAD_ONLY`**：告知使用者目前分支超前遠端，無遠端進度需要拉取，並建議執行 `/github-flow-push`。
- **`NO_REMOTE`**：告知使用者尚未設定任何遠端儲存庫。
- **`DIRTY_WORKTREE`**：在同回合呼叫 `ask_question` 詢問：
  1. `先暫存變更（git stash）後拉取，拉取完畢再還原（git stash pop）` → 呼叫 `git_pull(mode: "stash-and-pull")`。
  2. `將目前的修改先建立 Commit 後再拉取` → **立即中止並提示使用者先執行 `/github-flow-commit`**（嚴禁在本技能代為提交）。
  3. `放棄本地未提交的修改（git reset --hard）後拉取` → 確認後透過 `run_command` 執行 `git reset --hard HEAD` 後再呼叫 `git_pull(mode: "ff-only")`。
  4. `取消拉取操作`。
- **`DIVERGED`**：在同回合呼叫 `ask_question` 詢問：
  1. `以變基方式拉取（git pull --rebase），保持線型歷史整潔` → 呼叫 `git_pull(mode: "rebase")`。
  2. `以普通合併方式拉取（git pull --no-rebase），建立合併節點` → 呼叫 `git_pull(mode: "no-rebase")`。
  3. `放棄本地提交，強制對齊遠端（git reset --hard @{u}）` → 確認後執行。
  4. `取消拉取操作`。
- **`NO_UPSTREAM_REMOTE_EXISTS` / `NO_UPSTREAM_REMOTE_MISSING`**：在同回合呼叫 `ask_question` 詢問追蹤同名分支並拉取（`git_pull(mode: "set-upstream-and-pull")`）、拉取 `main`（`git_pull(mode: "pull-main")`）或取消。
- **`DETACHED_HEAD`**：在同回合呼叫 `ask_question` 詢問建立新分支（`git_branch_guard`）或切回 `main` 後拉取（`git_merge(action: "checkout", targetBranch: "main")` + `git_pull(mode: "ff-only")`）。

### 第三步：衝突處理（若 `git_pull` 回傳 `CONFLICT`）

在說明衝突檔案的**同一個回覆回合（Same Turn）**內立即呼叫 `ask_question` 詢問（嚴禁只輸出衝突文字等待「繼續」）：
1. `請 AI 協助分析衝突標記並逐一排解衝突檔案`：編輯排解 `conflictFiles` 後，**直接呼叫 `git_commit(repoPath, message: "Merge branch '<remote>/<branch>' into <當前分支>", files: conflictFiles)`** 完成合併提交，**嚴格禁止執行原生 `git commit`**。
2. `中止本次拉取並還原至拉取前狀態`：呼叫 `git_pull(repoPath, mode: "abort")`。
3. `由我自行手動編輯檔案解決衝突`：保留衝突標記並提示完成後可使用 `/github-flow-commit` 提交。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**。
2. **嚴格禁止跨技能越界代理提交**：工作區有未提交修改且使用者選擇先提交時，必須中止並指引 `/github-flow-commit`。
3. **嚴格禁止在非乾淨狀態下逕行執行拉取**。
