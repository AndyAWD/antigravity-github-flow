---
name: github-flow-tag
description: 依據 SemVer 2.0.0 規範，分析 main 主分支上未標籤的合併節點，自動判斷版號並打上 vX.Y.Z 格式的 Tag。支援手動指定版號。若不在主分支則拒絕執行。當發現多個未標籤合併節點時，會詢問使用者範圍。當使用者輸入 /github-flow-tag 時觸發。
---

# 自動版號標記（SemVer Tagging）

透過 `antigravity-github-flow_git` MCP 伺服器為 `main`（或 `master`）主分支的合併節點依據語意化版本（SemVer 2.0.0）規範打上附註標籤（Annotated Tag）。

## 什麼時候觸發此技能？

1. 當使用者輸入 `/github-flow-tag`。
2. 當使用者要求「打 tag」、「標記版本」、「自動判斷版號」時。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟（`檢查主分支與工作區狀態`、`分析提交與計算 SemVer 版號`、`建立版本標籤`、`推送標籤至遠端`），於第一步平行設為 `in_progress`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行的實作步驟

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入工作區根目錄絕對路徑 `repoPath`。

### 第一步：一次探索（工作區、主分支防護與遠端同步）

1. 平行呼叫 `git_fetch(repoPath)`（若有遠端）與 `git_repo_status(repoPath)`。
2. **防越界檢查**：
   - 若 `hasTrackedChanges === true`：立即中止並提示先執行 `/github-flow-commit`（未追蹤檔案不阻擋）。
   - 若 `currentBranch` 不是 `main` 或 `master`：立即中止並告知「標記版本號必須在 `main` 主分支上執行，請先切換至 `main` 分支」（嚴禁代為切換或提交）。
3. 若主分支落後遠端（`behind > 0`），呼叫 `git_pull(repoPath, mode: "ff-only")` 確保主分支為最新狀態。

### 第二步：檢查手動指定版號或計算 SemVer 版號

1. **若使用者已明確指定版號**（例如 `/github-flow-tag v1.2.3`）：
   - 跳過 SemVer 分析，直接呼叫 `git_tag(repoPath, action: "create", tagName: "<手動版號>")`。
2. **若未手動指定版號**：
   - 呼叫 `git_tag(repoPath, action: "list-untagged")` 取得 `latestTag`、`commitsSinceLatestTag` 與 `mergeCommitsSinceLatestTag`。
   - 若存在 `latestTag` 且 `commitsSinceLatestTag.length === 0`：告知「目前主分支所有提交皆已打過標籤，無需重複標記」並結束。
   - 若 `mergeCommitsSinceLatestTag.length > 1`：在說明未標籤合併節點的**同一個回覆回合（Same Turn）**內立即呼叫 `ask_question` 詢問要僅標記最近一次合併節點或全部合併節點（嚴禁只輸出文字選項就結束回合等待使用者輸入「繼續」，亦嚴禁以純文字編號取代 `ask_question`）：
     ```json
     {"questions":[{"question":"偵測到多個尚未打標籤的合併節點，請問要如何標記版本標籤？","options":["僅為最近一次合併節點標記新版號","逐一為所有未標籤合併節點標記版號","取消標記操作"],"is_multi_select":false}]}
     ```
   - 若尚無任何標籤（`isInitialRelease === true`）：預設初始版號為 `v1.0.0`（或參考 `package.json` 的 `version` 加上 `v` 前綴）。
   - 否則優先檢查 `latestTag..HEAD` 區間內是否已更新專案版號定義檔（如 `package.json`、`plugin.json`）且版號高於 `latestTag`；若有則優先採用該版號（加上 `v` 前綴）。
   - 若版號定義檔未變更，則依 SemVer 2.0.0 規則分析提交紀錄：`BREAKING CHANGE` / `feat!:` / `fix!:` → MAJOR；`feat:` → MINOR；`fix:` / `perf:` / `refactor:` → PATCH；若區間僅含 `docs:`、`chore:`、`test:`、`ci:`、`style:` 且未更新版號檔，預設以 PATCH（`X.Y.Z+1`）遞增，產出帶 `v` 前綴之新版號。

### 第三步：建立標籤並推播

1. 呼叫 `git_tag(repoPath, action: "create", tagName: "<版號>", targetCommit: "<目標節點或省略>")`。
2. 總結打上的標籤後，執行 `github-flow-push` 技能（呼叫 `git_push` 帶 `followTags: true`）將標籤同步至遠端。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**。
2. **嚴格禁止跨技能越界代理提交或私自切換分支**。
