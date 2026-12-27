# antigravity-github-flow

[English](README.md) | 繁體中文

一個專為 Google Antigravity（AGY）設計的外掛程式（Plugin），提供極簡、敏捷且符合 GitHub 工作流程（GitHub Flow）標準的自動化工作管線。

全面支援 Google Antigravity 的三大核心平台：Antigravity 命令列介面（Command-Line Interface）（`agy`）、Antigravity 整合開發環境（Integrated Development Environment）以及 Antigravity 2.0 桌面應用程式。

本外掛程式內建零相依性的模型脈絡協定（Model Context Protocol）伺服器，依據慣例式提交（Conventional Commits）v1.0.0 規範自動產生精確的 Git 提交（Commit），並以單一 `main` 主分支為核心，串聯分支建立、拉取請求（Pull Request）發布、中英雙語發布說明（Release Notes）與雙語說明文件生成等完整生命週期。同時支援以單一規範來源建置自包含的 Remote Agents 文件規範技能（`github-flow-docs-spec`）。

## 如何安裝

透過 Antigravity 命令列介面進行全域安裝：

```bash
agy plugin install https://github.com/AndyAWD/antigravity-github-flow
```

## 特色亮點

1. **內建零相依性模型脈絡協定伺服器（`antigravity-github-flow_git`）**：以純 Node.js 18+ 實作 14 個 Git 與 GitHub CLI（`gh`）結構化工具（免執行 `npm install`），採預設延遲載入（Lazy Loading）；首次核准伺服器權限（`mcp(antigravity-github-flow_git/*)`）後，14 項 Git 與 GitHub 操作皆免逐次終端機確認。
2. **選用輕量級執行專員（`git-runner`）**：可透過 `/agents` 或 `agy --agent git-runner` 切換至 `model: flash` 專員（`mainAgent: true`、`inheritMcp: true`），專注處理 Git 工作流程並節省高階模型額度。
3. **即時步驟進度清單（`update_steps`）**：於多步驟技能中顯示即時進度（`N/M steps`），並自動相容舊版環境。
4. **慣例式提交與精準暫存隔離**：自動拆分工作區變更為獨立邏輯提交，透過 `git commit --only` 保留使用者其他已暫存檔案，並在結尾標註人工智慧（Artificial Intelligence）產生者簽名（`Generated-by`）。
5. **敏捷單一主幹與多軌安全同步**：以 `main` 主分支為核心，內建非當前分支本地快轉與診斷決策樹，兼顧效率與工作區安全。
6. **標準化雙語文件、版本發布與 Remote Agents 規範技能**：整合多語系拉取請求範本、中英雙語 GitHub Release 發布說明、雙語說明文件智慧同步，以及自包含 Remote Agents 規範技能建置（執行 `npm run build:remote-skill` 產出 12 個檔案至 `dist/github-flow-docs-spec/`，內含單一雙模 `validate-docs.js` 腳本，支援官方 GitHub 外掛 `preflight` 預檢、雙軌降級與 GraphQL `HTTP 403` REST 降級指引，無須本機伺服器），可直接於 **Plugins > Skills** 點選 **`+`（Add Skill）** 上傳為個人技能，或複製至目標儲存庫的 `.agents/skills/github-flow-docs-spec/`。

## 如何管理與切換外掛程式

• 列出已安裝外掛：

  ```bash
  agy plugin list
  ```

• 啟用外掛：

  ```bash
  agy plugin enable antigravity-github-flow
  ```

• 停用外掛：

  ```bash
  agy plugin disable antigravity-github-flow
  ```

• 移除外掛：

  ```bash
  agy plugin uninstall antigravity-github-flow
  ```

## 專案資料夾目錄

```text
antigravity-github-flow/
├── .github/
│   └── PULL_REQUEST_TEMPLATE.md
├── agents/
│   └── git-runner.md
├── assets/
│   └── logo.svg
├── mcp_config.json
├── plugin.json
├── package.json
├── LICENSE
├── README.md
├── README.zh-TW.md
├── remote-skill/
│   └── github-flow-docs-spec/
│       ├── SKILL.md
│       ├── references/
│       │   ├── github-plugin-bridge.md
│       │   ├── pr-spec.md
│       │   ├── readme-spec.md
│       │   └── release-spec.md
│       └── scripts/
│           └── validate-docs.js
├── scripts/
│   ├── build-remote-skill.mjs
│   ├── mcp/
│   │   ├── gh-tools.mjs
│   │   ├── git-exec.mjs
│   │   ├── git-tools.mjs
│   │   └── server.mjs
│   └── shared/
│       └── docs-validators.mjs
├── templates/
│   ├── README.template.md
│   ├── README.zh-TW.template.md
│   ├── RELEASE.template.md
│   ├── PULL_REQUEST_TEMPLATE.md
│   ├── PULL_REQUEST_TEMPLATE.en.md
│   └── PULL_REQUEST_TEMPLATE.bilingual.md
├── tests/
│   ├── mcp-server.test.mjs
│   ├── remote-skill.test.mjs
│   └── skills-guardrails.test.mjs
└── skills/
    ├── github-flow-auto-next/
    ├── github-flow-commit/
    ├── github-flow-fetch/
    ├── github-flow-github-pr/
    ├── github-flow-github-release/
    ├── github-flow-init/
    ├── github-flow-merge/
    ├── github-flow-pull/
    ├── github-flow-push/
    ├── github-flow-sync-readme/
    ├── github-flow-tag/
    └── github-flow-version/
```

## 指令功能說明

安裝完成後，可在任何 AGY 介面透過語意對話或輸入對應的斜線指令（Slash Command）觸發：

### 1. 智慧導航（Auto Next）

```text
/github-flow-auto-next
```

- **使用情境**：不確定下一步該做什麼，或希望由人工智慧自動推進 GitHub Flow 開發流程時。
- **運作流程**：
  1. 一次呼叫 `git_fetch` 與 `git_repo_status` 完成遠端狀態擷取與全景診斷。
  2. 依序執行基礎建設（初始化與初始提交）、進行中衝突／作業排解、分離標頭、主分支補建與已合併分支清理防護。
  3. 依工作區變更與遠端狀態導向 `/github-flow-commit`、`/github-flow-pull` 或 `/github-flow-push`，並避免推播 0 提交空分支或被刻意保留的未追蹤檔案卡住。
  4. 依分支狀態互動推進拉取請求（含舊 PR 已合併後新增提交之防護）、合併、標籤與未發布之 GitHub Release 檢查，並透過 `update_steps` 回報進度。

### 2. 慣例式提交（Commit）

```text
/github-flow-commit
```

- **使用情境**：開發告一段落，準備將工作區變更寫入版本歷史時。
- **運作流程**：
  1. 平行呼叫 `git_repo_status`、`git_inspect_untracked` 與 `git_analyze_changes`，檢視未追蹤檔案並輸出可點擊之 Markdown 表格。
  2. 將主分支處置、未追蹤檔案多選勾選與未選取檔案處置整合為單次 `ask_question` 確認。
  3. 呼叫 `git_branch_guard` 與 `git_commit` 分組提交，精準提交指定檔案而不影響既有暫存區，並附上 `Generated-by` 簽名。

### 3. 分支合併（Merge）

```text
/github-flow-merge
```

- **使用情境**：功能或修復開發完成，準備整併回 `main` 主分支時。
- **運作流程**：
  1. 透過 `git_repo_status` 與 `git_fetch` 檢查乾淨狀態與遠端進度。
  2. 詢問使用者偏好發起 GitHub 拉取請求或於本地直接合併。
  3. 本地合併呼叫 `git_merge` 執行 `--no-ff` 合併，完成後詢問是否清理本地／遠端分支。

### 4. 發布拉取請求（GitHub PR）

```text
/github-flow-github-pr
```

- **使用情境**：準備從工作分支向 `main` 主分支發起程式碼審查時。
- **運作流程**：
  1. 檢查非主分支狀態、`gh_pr` 登入狀態，並自動偵測分支是否尚未升版號或多檔版號不一致。
  2. 將「語意化版號選擇（條件式）」與「拉取請求偏好語言（繁體中文、英文、中英雙語對照）」整合於單次 `ask_question` 確認。
  3. 若選擇升版號則透過 `git_commit` 提交並推播，再產出純文字無表情符號的結構化說明並透過 `gh_pr(action: "create" / "edit")` 發布或更新至 GitHub。

### 5. 遠端推播（Push）

```text
/github-flow-push
```

- **使用情境**：將本地端變更與標籤同步上傳至遠端儲存庫時。
- **運作流程**：
  1. 透過 `git_repo_status` 與 `git_fetch` 檢查工作區與遠端狀態。
  2. 確認本地未落後遠端後，呼叫 `git_push` 推送分支與標籤並建立追蹤。

### 6. 遠端狀態擷取（Fetch）

```text
/github-flow-fetch
```

- **使用情境**：擷取遠端最新變更與標籤，並在本地多軌快轉更新所有非當前分支時。
- **運作流程**：
  1. 呼叫 `git_fetch` 執行 `git fetch --all --prune --tags`。
  2. 安全快轉所有非當前本地分支，遇分叉或無追蹤分支則安全略過。

### 7. 遠端拉取（Pull）

```text
/github-flow-pull
```

- **使用情境**：整合遠端最新進度至當前工作分支時。
- **運作流程**：
  1. 先後呼叫 `git_fetch` 與 `git_pull_status` 同步全域狀態並診斷分支。
  2. 工作區乾淨且可快轉時呼叫 `git_pull(mode: "ff-only")`，異常狀態則以 `ask_question` 提供排解選單。

### 8. 語意化版號管理（Version）

```text
/github-flow-version
```

- **使用情境**：在當前分支準備發起拉取請求或打標籤前，依語意化版本（Semantic Versioning）同步更新專案版號時。
- **運作流程**：
  1. 掃描專案所有版號定義檔（`package.json`、`plugin.json`、`build.gradle`、`pyproject.toml`、`Cargo.toml` 等）並依提交紀錄推算語意化版本。
  2. 未指定版號或偵測到跨檔版號不一致時，透過 `ask_question` 提供候選版號供選擇。
  3. 同步更新所有版號定義檔並透過 `git_commit` 精準提交。
- **參數與範例**（選用）：
```text
/github-flow-version [vX.Y.Z]
```

### 9. 自動版號標記（Tag）

```text
/github-flow-tag
```

- **使用情境**：在 `main` 主分支完成合併後，為節點標記正式版本標籤時。
- **運作流程**：
  1. 透過 `git_repo_status` 與 `git_fetch` 確認位於乾淨的 `main` 或 `master` 主分支。
  2. 呼叫 `git_tag(action: "list-untagged")` 分析合併節點與計算語意化版本。
  3. 呼叫 `git_tag(action: "create")` 建立 `vX.Y.Z` 附註標籤並透過 `git_push` 同步至遠端。
- **參數與範例**（選用）：
```text
/github-flow-tag [vX.Y.Z]
```

### 10. 建立 GitHub 發布（GitHub Release）

```text
/github-flow-github-release
```

- **使用情境**：在 GitHub 儲存庫上建立正式發布說明時。
- **運作流程**：
  1. 透過 `git_repo_status` 取得正確的前一個標籤（`previousTag`）避免比對退化，並支援透過 `gh_release(action: "view" / "list")` 檢視既有發布。
  2. 依據慣例式提交分類與外掛標準範本（`templates/RELEASE.template.md`）產生中英文雙語變更日誌（無表情符號）與比對連結。
  3. 審閱確認後透過 `gh_release(action: "create" / "edit")` 發布或更新，並於伺服器層自動驗證範本格式。

### 11. 專案初始化（Init）

```text
/github-flow-init
```

- **使用情境**：全新專案一鍵搭建 GitHub Flow 單一主分支基礎架構時。
- **運作流程**：
  1. 透過 `git_repo_status` 檢查儲存庫狀態。
  2. 呼叫 `git_init` 初始化儲存庫並確保主分支為 `main`，若為空白儲存庫則透過 `git_commit` 建立初始提交。

### 12. 說明文件智慧同步（Sync Readme）

```text
/github-flow-sync-readme
```

- **使用情境**：全新建立、增量更新或結構重構專案的雙語說明文件時。
- **運作流程**：
  1. 解析專案設定檔、`agents/`、`assets/`、`mcp_config.json`、`scripts/mcp/`、`hooks.json`、`rules/`、`templates/` 與 `skills/` 目錄。
  2. 自動判定執行模式（全新建立、增量更新或結構重構）。
  3. 依標準規格同步產生對稱的 `README.md`（英文）與 `README.zh-TW.md`（繁體中文）。

## 授權條款

本專案採用 MIT 授權條款釋出，詳情請參閱 [LICENSE](LICENSE) 檔案。
