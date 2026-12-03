---
name: github-flow-push
description: 執行推播將本地變更與標籤安全推送到遠端儲存庫。當使用者輸入 /github-flow-push 時觸發。
---

# 遠端推播（Push）

透過 `antigravity-github-flow_git` MCP 伺服器將本地端的提交與標籤安全推送到遠端 GitHub 儲存庫。

## 什麼時候觸發此技能？

1. 當使用者輸入 `/github-flow-push`。
2. 當使用者提及「幫我 push」、「推送到 GitHub」、「備份到遠端」時。

## 執行的實作步驟

1. **工作區與遠端檢查（防越界）**
   - 呼叫 `git_repo_status`（傳入 `repoPath`）與 `git_fetch(repoPath)`（若已有遠端）。
   - 若 `hasTrackedChanges === true`：
     - 提醒使用者：「偵測到工作區尚有已追蹤檔案之未提交變更。`push` 僅會推送已提交的 Commit，不會推送未提交的檔案。若您希望將目前的修改一併推送，請先執行 `/github-flow-commit` 完成提交。」
     - 若同時 `behind > 0`，**必須強制中止流程**，要求使用者先執行 `/github-flow-commit` 再推播。
     - **嚴格防越界**：嚴禁詢問代為提交或執行原生 `git add`/`git commit`。（未追蹤檔案不阻擋推播。）
   - 若 `remotes.length === 0`：告知使用者目前為純本地儲存庫，正常結束。

2. **防呆檢查與推播**
   - 呼叫 `git_push(repoPath, setUpstream: true, followTags: true)`。
   - 若回傳 `code: "BEHIND_REMOTE"`：說明遠端已有新提交，引導使用者執行 `/github-flow-pull` 完成整合後再推播。
   - 推播成功後回報遠端與分支狀態。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**。
2. **嚴格禁止跨技能越界代理提交**。
