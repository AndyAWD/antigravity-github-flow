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
> 1. **禁止過渡宣告停等**：命中任何子技能或後續步驟（如轉入 `github-flow-commit`、`github-flow-init`、`github-flow-tag`、`github-flow-pull`、`github-flow-push`、`github-flow-merge`、`github-flow-github-pr`、`github-flow-github-release`）時，**嚴禁只輸出過渡性說明文字就結束回合**，必須在同一回合直接呼叫下一個工具或 `ask_question`。
> 2. **同回合強制呼叫 `ask_question`**：所有互動確認點必須在輸出前置表格／說明文字的**同一個回覆回合（Same Turn）內立即附上 `ask_question` 工具呼叫**；嚴禁只輸出文字就結束回合等待使用者輸入「繼續」，亦嚴禁以純文字編號選項取代 `ask_question` 工具呼叫（若需更新 `update_steps` 可於同回合平行送出）。

請在背景安靜檢查，不要將生硬的指令輸出給使用者，只需用親切白話文說明即將執行的動作。

### 階段零：一次探索（前置 Fetch 與全景診斷）

1. 呼叫 `git_fetch`（僅當專案已設定遠端時會實際連網；無遠端或非儲存庫時會安全回傳 `no_remote` 或 `not_a_repo`，皆屬安全預期結果，無須中斷）。
2. 呼叫 `git_repo_status` 取得完整狀態：`isRepo`、`hasHeadCommit`、`hasDefaultBranch`、`hasConflict`、`inProgressOperation`、`hasUnresolvedConflicts`、`conflictFiles`、`isDetachedHead`、`hasTrackedChanges`、`hasUntrackedFiles`、`isMergedIntoDefault`、`mergeDetectionMethod`、`remotes`、`upstream`、`ahead`、`behind`、`aheadOfDefault`、`behindDefault`、`conflictsWithDefault`、`latestTag`、`headIsTagged`、`headExactTag`、`untaggedCommits`。
3. **本階段為無條件前置準備動作，執行完畢後必須繼續向下評估後續狀態機判斷，不可在此處提前終止流程。**

---

### 狀態診斷與優先順序檢查（依序向下評估，命中第一項即執行）

1. **檢查 1：基礎建設與初始儲存庫（`!isRepo || !hasHeadCommit`）**
   - **子情境 1A**：若 `!isRepo` 且工作區為空白，或 `isRepo && !hasHeadCommit && !hasTrackedChanges && !hasUntrackedFiles`：
     - 向使用者說明「目前專案還沒設定好版本控制，我來協助初始化單一 `main` 主分支架構！」，接著讀取並執行 `github-flow-init` 技能。
   - **子情境 1B**：若 `!isRepo` 但目錄已有專案檔案，或 `isRepo && !hasHeadCommit && (hasTrackedChanges || hasUntrackedFiles)`：
     - 先呼叫 `git_init(repoPath, defaultBranch: "main")` 確保儲存庫已初始化且 `HEAD` 指向 `main`，接著**不中斷**直接讀取並執行 `github-flow-commit` 技能在 `main` 主分支完成初始提交（尚無初始提交時禁止切出子分支）。

2. **檢查 2：衝突或進行中作業排解（`hasConflict === true`）**
   - **嚴格禁止呼叫 `github-flow-commit` 技能進行一般拆單提交**。
   - **子情境 2A（`hasUnresolvedConflicts === true`，即 `conflictFiles.length > 0`）**：
     - 說明目前儲存庫處於 `inProgressOperation`（如合併、變基、揀選或還原）衝突狀態及衝突檔案清單，在同一個回覆回合立即呼叫 `ask_question`：
       ```json
       {"questions":[{"question":"偵測到目前儲存庫處於衝突狀態，請問您希望如何處理？","options":["請 AI 協助檢視並排解衝突檔案","中止目前操作並還原工作區（執行 abort）","暫不處理，由我稍後手動排解"],"is_multi_select":false}]}
       ```
     - 若選擇「中止目前操作並還原工作區（執行 abort）」，呼叫 `git_pull(repoPath, mode: "abort")`。
   - **子情境 2B（`hasUnresolvedConflicts === false`）**：
     - 說明衝突檔案皆已標記排解，但 `inProgressOperation` 尚未收尾。確認檔案內無殘留衝突標記後，在同一個回覆回合立即呼叫 `ask_question`：
       ```json
       {"questions":[{"question":"偵測到衝突檔案已標記排解，但進行中作業尚未完成收尾。請問下一步要如何處理？","options":["完成目前的進行中作業收尾","中止目前操作並還原工作區（執行 abort）"],"is_multi_select":false}]}
       ```
     - 若選擇「完成目前的進行中作業收尾」：
       - 若 `inProgressOperation === "rebase"`：須執行變基繼續（透過 `run_command` 執行 `GIT_EDITOR=true git rebase --continue`），**嚴格禁止對進行中變基直接呼叫 `git_commit`**。
       - 若 `inProgressOperation` 為 `"merge"`、`"cherry-pick"` 或 `"revert"`：呼叫 `git_commit` 完成收尾提交。

3. **檢查 3：分離標頭狀態（`isDetachedHead === true`）**
   - 在同一個回覆回合立即呼叫 `ask_question` 引導脫困：
     ```json
     {"questions":[{"question":"目前處於分離標頭（Detached HEAD）狀態，未綁定任何具名分支。請問您希望如何處理？","options":["從目前位置建立新分支以保留進度","切換回 main 主分支（僅限工作區無已追蹤修改時）","暫不處理，維持目前狀態"],"is_multi_select":false}]}
     ```
   - 選第一項時確認分支簡稱並呼叫 `git_branch_guard`；選第二項時呼叫 `git_merge(repoPath, action: "checkout", targetBranch: defaultBranch)`。

4. **檢查 4：缺少主分支修復（`hasHeadCommit && !hasDefaultBranch`）**
   - 若 `hasTrackedChanges === true`：先讀取並執行 `github-flow-commit` 保護變更，再呼叫 `git_init(repoPath, defaultBranch: "main")` 補建 `main` 主分支。
   - 若 `hasTrackedChanges === false`：直接呼叫 `git_init(repoPath, defaultBranch: "main")` 補建 `main` 主分支後繼續向下評估。

5. **檢查 5：已合併分支檢測（`isMergedIntoDefault === true`）**
   - **子情境 5A（同時存在未提交變更：`hasTrackedChanges || hasUntrackedFiles`）**：
     - 為防止復活已合併舊分支，在同一個回覆回合立即呼叫 `ask_question` 提醒目前分支已合併至主分支：
       ```json
       {"questions":[{"question":"目前分支已合併至主分支，但工作區仍有未提交變更。請問您希望如何處理？","options":["暫存修改並切換至從最新 main 建立的新分支後提交","取消操作，由我手動確認"],"is_multi_select":false}]}
       ```
     - 若選擇第一項：若僅有未追蹤檔案，先呼叫 `git_merge(repoPath, action: "checkout", targetBranch: defaultBranch)`（若有遠端再呼叫 `git_pull(repoPath, mode: "ff-only")`）後讀取並執行 `github-flow-commit`；若有已追蹤修改，依序暫存（`git stash push -m "auto-next-move"`）、切回主分支並快轉拉取、呼叫 `git_branch_guard` 建立新分支、還原暫存（`git stash pop`），最後讀取並執行 `github-flow-commit`。
   - **子情境 5B（工作區無已追蹤未提交變更）**：
     - 先記下 `mergedBranch = currentBranch`，向使用者說明「目前分支的變更已在 `main` 主分支合併完成！我將協助您切換回主分支並同步最新進度。」
     - 連續呼叫 `git_merge(repoPath, action: "checkout", targetBranch: defaultBranch)`、若有遠端則呼叫 `git_pull(repoPath, mode: "ff-only")`。
     - 在同一個回覆回合立即呼叫 `ask_question` 詢問是否刪除已合併分支（**嚴格禁止再次推播或重複發起 PR**）：
       ```json
       {"questions":[{"question":"已切換回主分支。請問是否要清理剛才已合併的本地分支？","options":["刪除已合併的本地分支","保留分支，暫不刪除"],"is_multi_select":false}]}
       ```
     - 若選擇刪除本地分支，呼叫 `git_merge(repoPath, action: "delete-local-branch", sourceBranch: mergedBranch, forceDelete: mergeDetectionMethod === "squash-tree")`。

6. **檢查 6：保護工作進度（`hasTrackedChanges || hasUntrackedFiles`）**
   - **子情境 6A（`hasTrackedChanges === true && behind > 0`）**：
     - 在同一個回覆回合立即呼叫 `ask_question` 詢問處理順序：
       ```json
       {"questions":[{"question":"偵測到工作區有未提交變更，且遠端已有新提交。請問您希望如何處理？","options":["先暫存修改並快轉拉取遠端最新進度（stash-and-pull），再進行提交","直接以目前基底先進行提交（執行 github-flow-commit 技能）","取消操作"],"is_multi_select":false}]}
       ```
   - **子情境 6B（`hasTrackedChanges === true && behind === 0`）**：
     - 向使用者說明「發現您有寫好的新程式碼，我先幫您把進度存起來！」，接著讀取並執行 `github-flow-commit` 技能。**嚴格禁止直接拼湊或執行原生 `git commit` 指令**。
   - **子情境 6C（`!hasTrackedChanges && hasUntrackedFiles`）**：
     - 若同時存在待推進的後續版控動作（如 `behind > 0`、`ahead > 0`、非主分支 `aheadOfDefault > 0`、或主分支有 `untaggedCommits.length > 0` / `headIsTagged === true`）：在同一個回覆回合立即呼叫 `ask_question` 避免使用者刻意保留的未追蹤檔案卡死後續流程：
       ```json
       {"questions":[{"question":"目前僅有未追蹤檔案，同時偵測到尚有待推進的版本控制動作。請問您希望如何處理？","options":["略過未追蹤檔案，直接推進下一步版本控制動作","先檢視並提交未追蹤檔案（執行 github-flow-commit 技能）"],"is_multi_select":false}]}
       ```
     - 若無其他待推進動作：直接讀取並執行 `github-flow-commit` 技能。

7. **檢查 7：遠端同步與協作（`remotes.length > 0`）**
   - **條件 1**：`behind > 0`（含 `ahead > 0 && behind > 0`）→ 讀取並執行 `github-flow-pull` 技能。
   - **條件 2**：`ahead > 0 && behind === 0` → 讀取並執行 `github-flow-push` 技能。
   - **條件 3**：`!upstream`（尚未建立上游追蹤）：
     - 先呼叫 `git_pull_status(repoPath)` 檢查遠端是否已有同名分支：
       - `NO_UPSTREAM_REMOTE_EXISTS` → 呼叫 `git_pull(repoPath, mode: "set-upstream-and-pull")` 同步（若因分叉回傳 `PULL_FAILED` 則轉入 `github-flow-pull` 分叉選單；若同步後本地仍超前則執行 `github-flow-push`）。
       - `NO_UPSTREAM_REMOTE_MISSING` → 若當前為主分支（`main`/`master`）或 `aheadOfDefault > 0`（工作分支已有新提交），讀取並執行 `github-flow-push` 建立遠端備份；若為非主分支且 `aheadOfDefault === 0`（剛建立之空工作分支），**禁止自動推播空分支**，直接進入檢查 8 情境 2A。

8. **檢查 8：流程推進（Flow Progression）**
   - **情境 1：目前在 `main` 或 `master` 主分支**：
     - **1A：有新提交尚未打標籤（`untaggedCommits.length > 0`）**：
       - 無論是否已有 `latestTag`，皆於同一個回覆回合立即呼叫單次整合的 `ask_question`（說明距離 `latestTag` 或初始至今的未標記提交數，不強制自動推 Tag）：
         ```json
         {"questions":[{"question":"目前在主分支且有尚未標記版本標籤的新提交。請問您接下來想做什麼？","options":["為目前主分支建立版本標籤（執行 github-flow-tag 技能）","開發新功能（建立 feature/* 分支）","修復 Bug（建立 fix/* 分支）","更新專案版號（執行 github-flow-version 技能）"],"is_multi_select":false}]}
         ```
       - 打完標籤後若具 GitHub 遠端，建議並引導執行 `github-flow-github-release`。
     - **1B：所有提交皆已標記（`untaggedCommits.length === 0`）且 `headIsTagged === true` 且 `remotes.length > 0`**：
       - 呼叫 `gh_release(repoPath, action: "view", tag: headExactTag)`：
         - 若 `exists === false && reason === "not_found"`：於同一個回覆回合立即呼叫 `ask_question` 提示該標籤尚未建立 GitHub Release：
           ```json
           {"questions":[{"question":"目前主分支最新標籤尚未建立對應的 GitHub Release。請問您接下來想做什麼？","options":["為該標籤建立雙語 GitHub Release（執行 github-flow-github-release 技能）","暫不建立，開發新功能（建立 feature/* 分支）","暫不建立，修復 Bug（建立 fix/* 分支）","同步更新雙語 README（執行 github-flow-sync-readme 技能）"],"is_multi_select":false}]}
           ```
         - 若已存在 Release 或非 GitHub 遠端（或無法查詢）：進入檢查 9。
   - **情境 2：目前在非主分支（工作分支）**：
     - **2A：工作分支尚無任何獨有新提交（`aheadOfDefault === 0`）**：
       - **嚴格禁止對 0 提交空分支發起 PR 或合併**。
       - 若 `behindDefault > 0`：於同一個回覆回合立即呼叫 `ask_question` 建議同步最新主分支進度或切回主分支：
         ```json
         {"questions":[{"question":"目前工作分支尚未有新提交，且落後主分支最新進度。請問您希望如何處理？","options":["將目前工作分支快轉同步至最新 main 主分支進度","切換回 main 主分支並同步最新進度","維持在此分支開始開發（目前無須版控變更）"],"is_multi_select":false}]}
         ```
         （選第一項時，若有遠端呼叫 `git_pull(repoPath, mode: "pull-main")`，純本地則合併主分支。）
       - 若 `behindDefault === 0`：告知已在工作分支就緒可開始撰寫程式碼，並於同一個回覆回合立即呼叫 `ask_question`：
         ```json
         {"questions":[{"question":"目前工作分支已就緒，尚未產生新提交。請問您希望如何進行？","options":["維持在此分支開始開發（目前無須版控變更）","更新專案版號（執行 github-flow-version 技能）","切換回 main 主分支"],"is_multi_select":false}]}
         ```
     - **2B：工作分支已有新提交（`aheadOfDefault > 0`）且有遠端（`remotes.length > 0`）**：
       - 呼叫 `gh_pr(repoPath, action: "view")` 檢查線上 PR 狀態：
         - 若 `exists === true && pr.state === "MERGED"`：
           - 若 `headMatchesPr === true || isMergedIntoDefault === true`：執行檢查 5 切回主分支並詢問清理舊分支。
           - 若 `headMatchesPr === false && !isMergedIntoDefault`（舊 PR 合併後又在同分支新增了未合併提交）：**嚴格禁止刪除分支**！於同一個回覆回合立即呼叫 `ask_question` 警告分支含有尚未合併的新提交：
             ```json
             {"questions":[{"question":"偵測到此分支的舊 PR 已合併，但目前分支又含有尚未合併的新提交。請問您希望如何處理？","options":["發起新的 Pull Request 審查（執行 github-flow-github-pr 技能）","直接在本地合併回主分支（執行 github-flow-merge 技能）","暫時保留分支，由我手動處理"],"is_multi_select":false}]}
             ```
         - 若 `exists === true && pr.state === "OPEN"`：
           - 告知目前 PR 編號與網址審查中，**嚴格禁止重複建立新 PR**（若 `behindDefault > 0` 須一併標註落後主分支及是否有 `conflictsWithDefault`），並於同一個回覆回合立即呼叫 `ask_question`（「同步最新主分支進度至目前工作分支」為條件式選項：僅當 `behindDefault > 0` 時動態納入 `options`，當 `behindDefault === 0` 時自 `options` 省略該項）：
             ```json
             {"questions":[{"question":"目前工作分支已有開啟中的 Pull Request 審查中。請問您希望如何處理？","options":["維持現狀，等待 PR 審查或繼續開發","更新既有 PR 的標題或說明（執行 github-flow-github-pr 編輯模式）","同步最新主分支進度至目前工作分支"],"is_multi_select":false}]}
             ```
         - 若無開啟中的 PR（`!exists` 或 `pr.state === "CLOSED"`）：
           - 若 `reason === "not_github_remote"`：於同一個回覆回合立即呼叫 `ask_question` 詢問是否執行 `github-flow-merge` 本地合併或保留分支繼續開發。
           - 否則（若 `behindDefault > 0` 須提示是否具 `conflictsWithDefault`）於同一個回覆回合立即呼叫 `ask_question`（「先同步最新主分支進度再決定」為條件式選項：僅當 `behindDefault > 0` 時動態納入 `options`，當 `behindDefault === 0` 時自 `options` 省略該項）：
             ```json
             {"questions":[{"question":"目前工作分支已有新提交且已推播至雲端。請問本功能或修復是否已開發完畢？","options":["是，發起 Pull Request 審查（執行 github-flow-github-pr 技能）","直接在本地合併回主分支（執行 github-flow-merge 技能）","先同步最新主分支進度再決定","否，仍在開發中，暫時保留分支"],"is_multi_select":false}]}
             ```
     - **2C：工作分支已有新提交（`aheadOfDefault > 0`）且為純本地儲存庫（`remotes.length === 0`）**：
       - 在同一個回覆回合立即呼叫 `ask_question` 詢問是否執行 `github-flow-merge` 本地合併回主分支或暫時保留分支：
         ```json
         {"questions":[{"question":"目前純本地工作分支已有新提交。請問是否準備合併回主分支？","options":["是，執行本地合併回主分支（執行 github-flow-merge 技能）","否，仍在開發中，暫時保留分支"],"is_multi_select":false}]}
         ```

9. **檢查 9：主分支新任務啟動選單（Fallback）**
   - 在 `main`/`master` 主分支且一切同步乾淨時，在同一個回覆回合立即呼叫 `ask_question` 顯示選單（嚴禁僅以純文字清單印出選單）：
     ```json
     {"questions":[{"question":"目前的專案狀態乾淨且已與遠端同步，接下來您想做什麼？","options":["開發新功能（建立 feature/* 分支）","修復 Bug（建立 fix/* 分支）","更新專案版號（執行 github-flow-version 技能）","同步更新雙語 README 說明文件（執行 github-flow-sync-readme 技能）"],"is_multi_select":false}]}
     ```
   - **明確定義分支建立執行方式**：當使用者於任何選單選擇建立 `feature/*` 或 `fix/*` 分支時，若對話上下文已提供任務名稱則轉為英文 kebab-case `<slug>` 直接呼叫 `git_branch_guard(repoPath, kind: "feature" | "fix", name: "<slug>")`；若尚未提供名稱，立即於同一個回覆回合呼叫 `ask_question` 讓使用者選擇建議簡稱或於自訂欄輸入分支名稱後，呼叫 `git_branch_guard` 建立並切換分支。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**：任何提交必須由 `github-flow-commit` 技能（經由 MCP `git_commit`）執行。
2. **嚴格禁止跨技能越界代理**：遇到未提交變更時，必須引導至 `github-flow-commit`。
3. **嚴格禁止衝動自動發起 PR、合併或打標籤推播**：必須先經過 `ask_question` 確認。
4. **嚴格禁止對 0 提交空分支推播、發起 PR 或合併**。
5. **嚴格禁止重複發起 PR 與復活／誤刪含未合併提交的分支**。
