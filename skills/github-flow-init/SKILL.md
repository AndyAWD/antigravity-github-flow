---
name: github-flow-init
description: 一鍵為全新專案搭建 GitHub Flow 標準的單一 main 主分支架構。當使用者輸入 /github-flow-init 時觸發。
---

# GitHub Flow 專案初始化（Init）

透過 `antigravity-github-flow_git` MCP 伺服器為新的 Git 儲存庫建立符合 GitHub Flow 規範的單一主分支架構。

## 什麼時候觸發此技能？

1. 當使用者輸入 `/github-flow-init`。
2. 當使用者要求「初始化專案」、「設定 GitHub Flow」、「建立 main 分支」時。

## 執行的實作步驟

1. **探索工作區狀態（防越界）**
   - 呼叫 `git_repo_status(repoPath)`。
   - 若已為儲存庫且 `hasTrackedChanges === true`：
     - **必須立即中止流程**，明確提示：「偵測到工作區尚有已追蹤檔案之未提交變更。初始化技能不處理既有程式碼提交，請先使用 `/github-flow-commit` 完成正規提交流程後再進行初始化。」

2. **初始化與設定單一主分支**
   - 呼叫 `git_init(repoPath, defaultBranch: "main")`。若專案有遠端，再呼叫 `git_fetch(repoPath)`。
   - 若為全新空白儲存庫（`!hasHeadCommit` 且 `!hasUntrackedFiles`）：
     - 建立基礎 `README.md` 檔案，並呼叫 `git_commit(repoPath, message: "chore: 初始化專案", files: ["README.md"])` 完成初始提交。
   - 若儲存庫已有其他未追蹤檔案但尚未建立任何提交：不得擅自代理提交，應中斷並指引使用者使用 `/github-flow-commit`。

3. **總結回報**
   - 告知使用者專案已初始化為 GitHub Flow 單一 `main` 主分支架構，可立即開始建立分支開發新功能。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**：初始提交必須統一由 MCP `git_commit` 執行。
2. **嚴格禁止跨技能越界代理提交**。
