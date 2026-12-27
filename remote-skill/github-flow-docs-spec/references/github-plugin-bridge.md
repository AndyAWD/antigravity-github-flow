# 官方 GitHub 外掛預檢與雲端協作橋接規範

本文件規範 `github-flow-docs-spec` 在 Remote Agents 環境與 Google Antigravity 官方 `github` 外掛（`gh` 啟動器）銜接時的前置檢查、雙軌降級策略、寫入安全閘門與常見錯誤處置。

## 1. 前置檢查（Preflight）

在執行任何 GitHub 寫入操作（或需透過官方 `gh` 同步認證之推送）前，優先執行單一雙模驗證腳本的 `preflight` 子指令：

```bash
node scripts/validate-docs.js preflight --repo <工作區根目錄>
```

（若不需檢查分支與 Git 身分，可省略 `--repo <工作區根目錄>`。）

腳本會輸出結構化 JSON（全程不讀取 `token.json`，亦不輸出任何憑證內容），重點欄位如下：

- `environment`：`'remote-agent'` 或 `'local'`
- `usingOfficialLauncher`：Remote Agents 環境是否偵測到官方 `/opt/antigravity/bin/gh` 啟動器
- `authenticated` / `authMethod` / `login`：登入狀態與帳號名稱（`gh auth status` 若回 `HTTP 403` 或 `"token is invalid"`，會自動改以 `gh api user --jq .login` 驗證）
- `readyForGitHubWrites`：是否可直接銜接 GitHub 寫入操作
- `nextAction`：`'ready'`、`'install-github-plugin'`、`'connect-github-plugin'`、`'ready-local'` 或 `'use-local-plugin-or-markdown'`
- `repo`（傳入 `--repo` 時）：是否為 Git 儲存庫、目前分支、`isProtectedBranch`（是否位於 `main`／`master`）、`hasTrackedChanges`、`originUrl` 與 `gitIdentityConfigured`

### 純指令備援（無 Node.js 18+ 或腳本無法執行時）

若當前環境無法執行 `node scripts/validate-docs.js`，改用以下純指令依序檢查：

```bash
command -v agy-plugin-proxy || true
test -x /opt/antigravity/bin/gh && echo "official gh ready" || echo "official gh missing"
gh auth status
```

若 `gh auth status` 回傳 `HTTP 403` 或 `"token is invalid"`，改執行 `gh api user --jq .login` 確認連線狀態（嚴禁執行 `gh auth token`）。

## 2. 未安裝／未登入時的雙軌降級策略

當 `readyForGitHubWrites === false` 時，依 `nextAction` 同時執行以下兩步：

1. **明確引導設定**：
   - `install-github-plugin`：提示使用者於 Antigravity 前往 **Plugins → GitHub** 安裝並啟用官方外掛（請勿另行下載裸 `gh` 執行檔）。
   - `connect-github-plugin`：提示使用者於 Antigravity 前往 **Plugins → GitHub** 連線帳號（請勿執行 `gh auth login`，亦絕不要求於對話貼上 Token）。
   - `use-local-plugin-or-markdown`：提示目前為非 Remote Agents 環境，若本機已安裝 `antigravity-github-flow` 外掛可優先改用本機外掛指令。
2. **提供不中斷備案**：同步詢問使用者是否先產出並通過格式驗證的完整 Markdown 內容（Commit 訊息、Pull Request 內文或 Release Notes）供手動複製貼上。

## 3. 四類寫入動作之安全閘門

涵蓋 **Commit**、**Push**、**Pull Request（create／edit）** 與 **GitHub Release（create／edit）**，一律遵守固定順序：

1. **前置檢查**：執行 `preflight --repo <工作區根目錄>` 確認環境、分支與官方 `gh` 狀態。
2. **驗證格式**：執行 `node scripts/validate-docs.js <commit|pr|release>`，確保回傳 `valid: true`（結束碼 `0`）。
3. **預覽與確認**：向使用者完整呈現擬定內容（目標分支／標籤、標題、內文與預計執行指令），取得使用者明確確認後方可寫入。
4. **執行寫入**：呼叫官方 `gh` 或 `git` 指令完成操作（在 Remote Agents 上執行一次官方 `gh` 即可由啟動器自動設定 `git` HTTPS 憑證輔助工具與預設 `user.name`／`user.email`）。
5. **回報結果**：輸出最終 Commit Hash 或產生的 GitHub URL（Pull Request／Release 網址）。

> 注意：在 Remote Agents 環境執行官方 `gh` 與純 `git` 時，請依官方建議分開執行命令，避免混寫同一行 `gh ... && git ...`。

## 4. 官方雲端護欄與排錯對照

### 嚴格禁止事項

- 嚴禁執行 `gh auth login` 或 `gh auth setup-git`（會破壞官方啟動器憑證接線）。
- 嚴禁自行下載裸 `gh` 執行檔至 `/tmp` 等目錄（會跳過官方 Token 注入）。
- 嚴禁印出或記錄 `GH_TOKEN`、`GITHUB_TOKEN` 或 `gh auth token` 輸出。
- 嚴禁未經使用者明確允許直接推送至 `main` 或 `master` 受保護主分支。

### GraphQL `HTTP 403` 自動降級 REST API

若環境強制唯讀 GraphQL 出口導致 `gh pr create`、`gh pr edit` 或 `gh pr comment` 回傳 `HTTP 403`，改用 REST API 寫入（並確保內文檔先通過 `validate-docs.js pr`）：

```bash
# 建立 Pull Request
gh api -X POST repos/{owner}/{repo}/pulls \
  -f title="<PR 標題>" \
  -F body=@/tmp/pr-body.md \
  -f head=<working-branch> \
  -f base=<base-branch>

# 編輯既有 Pull Request
gh api -X PATCH repos/{owner}/{repo}/pulls/<pr-number> \
  -f title="<PR 標題>" \
  -F body=@/tmp/pr-body.md

# 新增留言
gh api -X POST repos/{owner}/{repo}/issues/<pr-number>/comments \
  -F body=@/tmp/comment.md
```

### 其他常見限制與處置

- **私人儲存庫 `HTTP 404` 或 `Resource not accessible by integration`**：引導使用者前往 `https://github.com/apps/antigravity-for-github/installations/new` 授予 **Antigravity for GitHub** 應用程式存取權，並將該儲存庫加入目前專案資源。
- **Fork、新建或移除專案儲存庫**：在 Remote Agents 請改用內建工具 `fork_github_repository`、`create_github_repository`、`detach_github_repository`（勿直接執行 `gh repo fork` 或 `gh repo create`）。
- **GitHub Enterprise**：官方外掛僅支援 `github.com`，不支援自架 Enterprise 主機（`--hostname` / `GH_HOST`）。
