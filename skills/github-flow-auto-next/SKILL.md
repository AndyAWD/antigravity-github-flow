---
name: github-flow-auto-next
description: 專為不熟悉 Git 的使用者設計的自動模式，AI 會自動分析專案當前狀態，並決定下一步最適合的 GitHub Flow 操作（如初始化、提交、推播、發起 PR 或發布），並主動引導。當使用者輸入 /github-flow-auto-next 時觸發。
---

# 智慧導航（Auto Next）技能指令

## 什麼是此技能的目標？

當使用者輸入 `/github-flow-auto-next`，或是表達「我接下來要做什麼」、「自動幫我推進」時，請扮演貼心的版本控制管家，透過 `antigravity-github-flow_git` MCP 伺服器（`repoPath` 傳入工作區根目錄絕對路徑）自動分析當前工作區狀態並執行最合適的 GitHub Flow 操作。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 3～5 個簡短繁體中文步驟（例如：`擷取遠端並診斷專案狀態`、`確認執行方向`、`執行對應 GitHub Flow 動作`），並將第一步設為 `in_progress`（與第一步工具呼叫平行送出）。
- **推進與略過**：每完成一步即更新 `update_steps`；條件不符而略過之步驟標記為 `skipped`。
- **強制收尾**：輸出最終總結前，必須再呼叫一次 `update_steps` 將所有完成步驟標記為 `done`，避免介面停留在暫停圖示。
- **舊環境相容**：若當前環境無 `update_steps` 工具，改以一句話白話文進度回報替代。

## 執行的階段與判斷邏輯（一次探索 → 一次確認 → 一次連續執行）

> **防停等與同回合強制呼叫護欄**：
> 1. **禁止過渡宣告停等**：命中任何子技能或後續步驟（如轉入 `github-flow-commit`、`github-flow-init`、`github-flow-tag`、`github-flow-pull`、`github-flow-push`）時，**嚴禁只輸出過渡性說明文字就結束回合**，必須在同一回合直接呼叫下一個工具或 `ask_question`。
> 2. **同回合強制呼叫 `ask_question`**：所有互動確認點必須在輸出前置表格／說明文字的**同一個回覆回合（Same Turn）內立即附上 `ask_question` 工具呼叫**；嚴禁只輸出文字就結束回合等待使用者輸入「繼續」，亦嚴禁以純文字編號選項取代 `ask_question` 工具呼叫（若需更新 `update_steps` 可於同回合平行送出）。

請在背景安靜檢查，不要將生硬的指令輸出給使用者，只需用親切白話文說明即將執行的動作。

### 階段零：一次探索（前置 Fetch 與全景診斷）

1. 呼叫 `git_fetch`（僅當專案已設定遠端時會實際連網；無遠端時會安全回傳 `no_remote`），同步全域遠端與非當前本地分支。
2. 呼叫 `git_repo_status` 取得完整狀態（是否為 Git 儲存庫、衝突狀態、分離標頭、已追蹤與未追蹤變更、超前/落後、`isMergedIntoDefault` 含 Squash-Merge 樹狀比對、最新標籤與未標記提交）。
3. **本階段為無條件前置準備動作，執行完畢後必須繼續向下評估後續狀態機判斷，不可在此處提前終止流程。**

---

### 狀態診斷與優先順序檢查（依序向下評估，命中第一項即執行）

1. **前置檢查 A：衝突排解狀態檢測（`hasConflict === true`）**
   - **行動**：向使用者說明「偵測到目前儲存庫處於合併（Merge）或變基（Rebase）衝突狀態（衝突檔案：`conflictFiles`）。請先完成衝突檔案排解，或執行 `git_pull`（`mode: "abort"`）放棄變更。在衝突未排解前，嚴格禁止進行一般提交。」並結束流程。**嚴格禁止呼叫 `github-flow-commit` 技能**。

2. **前置檢查 B：分離標頭狀態檢測（`isDetachedHead === true`）**
   - **行動**：向使用者說明「目前處於分離標頭（Detached HEAD）狀態，未綁定任何具名分支。建議您切換回主幹分支或為目前節點建立分支後再繼續。」並結束流程。

3. **階段一：保護工作進度（`hasTrackedChanges || hasUntrackedFiles`）**
   - **行動**：向使用者說明「發現您有寫好的新程式碼，我先幫您把進度存起來！」，接著讀取並執行 `github-flow-commit` 技能。**嚴格禁止直接拼湊或執行原生 `git commit` 指令**。

4. **階段二：基礎建設（`!isRepo || !hasHeadCommit` 或缺少 `main`/`master` 主分支）**
   - **行動**：向使用者說明「目前專案還沒設定好版本控制」，接著讀取並執行 `github-flow-init` 技能。

5. **前置檢查 C：已合併分支檢測（`isMergedIntoDefault === true`）**
   - 若環境支援 `gh_pr`，亦可搭配 `gh_pr(action: "view")` 確認是否為 `MERGED`。
   - **行動**：向使用者說明「目前分支的變更已在 `main` 主分支合併完成！我將協助您切換回 `main` 主分支並清理已合併的本地分支。」連續呼叫 `git_merge(action: "checkout", targetBranch: defaultBranch)`、若有遠端則呼叫 `git_pull(mode: "ff-only")`，並詢問或建議以 `git_merge(action: "delete-local-branch", forceDelete: mergeDetectionMethod === "squash-tree")` 清理舊分支。**嚴格禁止再次推播或重複發起 PR**。

6. **階段三：同步與協作（`remotes.length > 0`）**
   - **條件 1**：`behind > 0` 或（`ahead > 0 && behind > 0`）→ 執行 `github-flow-pull` 技能。
   - **條件 2**：`ahead > 0 && behind === 0` → 執行 `github-flow-push` 技能。
   - **條件 3**：`!upstream`（尚未建立上游追蹤）：
     - 先透過 `git_pull_status` 檢查遠端是否已有同名分支（`NO_UPSTREAM_REMOTE_EXISTS` vs `NO_UPSTREAM_REMOTE_MISSING`）：
       - 遠端已存在同名分支 → 呼叫 `git_pull(mode: "set-upstream-and-pull")` 同步。
       - 遠端無同名分支 → 呼叫 `github-flow-push` 建立遠端備份。

7. **階段四：流程推進（Flow Progression）**
   - **情境 1：目前在 `main` 或 `master` 主分支，且有新節點尚未打標籤（`untaggedCommits.length > 0`）**：
     - 若存在 `latestTag`：讀取並執行 `github-flow-tag` 技能，接著建議執行 `github-flow-github-release`。
     - 若尚無任何標籤（`!latestTag`）：在同一個回覆回合立即呼叫 `ask_question` 詢問是否進行初版發布（執行 `github-flow-tag`）或暫不標記（進入階段五）：
       ```json
       {"questions":[{"question":"目前在 main 主分支且尚未建立任何版本標籤。請問是否準備進行初版發布？","options":["暫不標記，準備開發新功能（進入下一步選單）","是，進行初版發布並打上版本標籤（執行 tag 技能）"],"is_multi_select":false}]}
       ```
   - **情境 2：目前在非主分支，工作區乾淨且已推送到遠端**：
     - 呼叫 `gh_pr(action: "view")` 檢查線上 PR 狀態：
       - 若狀態為 `MERGED` → 執行前置檢查 C 清理流程。
       - 若已有 `OPEN` PR → 告知使用者目前 PR 審查中，**嚴格禁止重複執行 `github-flow-github-pr`**。
       - 若無開啟中的 PR → 在同一個回覆回合立即呼叫 `ask_question` 確認是否開發完成；選「是」則執行 `github-flow-github-pr`（或 `github-flow-merge`）：
         ```json
         {"questions":[{"question":"目前工作分支進度已推播至雲端。請問本功能或修復是否已開發完畢，準備發起 Pull Request 審查？","options":["是，功能已完成，準備發起 PR 審查","否，仍在開發中，暫時保留分支"],"is_multi_select":false}]}
         ```
   - **情境 3：純本地儲存庫（`remotes.length === 0`）**：
     - 在非主分支且工作區乾淨時，在同一個回覆回合立即呼叫 `ask_question` 詢問是否執行 `github-flow-merge` 合併回主分支。

8. **階段五：迷航求助（Fallback）**
   - 在 `main`/`master` 主分支且一切同步乾淨時，在同一個回覆回合立即呼叫 `ask_question` 顯示選單（嚴禁僅以純文字清單印出選單）：
     ```json
     {"questions":[{"question":"目前的專案狀態乾淨且已與遠端同步，接下來您想做什麼？","options":["開發新功能（建立 feature/* 分支）","修復 Bug（建立 fix/* 分支）","更新專案版號（執行 github-flow-version 技能）","從雲端擷取並拉取最新程式碼（執行 github-flow-pull 技能）"],"is_multi_select":false}]}
     ```

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**：任何提交必須由 `github-flow-commit` 技能（經由 MCP `git_commit`）執行。
2. **嚴格禁止跨技能越界代理**：遇到未提交變更時，必須引導至 `github-flow-commit`。
3. **嚴格禁止衝動自動發起 PR 或合併**：必須先經過 `ask_question` 確認。
4. **嚴格禁止重複發起 PR 與復活已合併分支**。
