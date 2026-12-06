---
name: github-flow-version
description: 依照語意化版本（Semantic Versioning / SemVer 2.0.0）規範，自動掃描並同步更新專案版號定義檔（支援 package.json、plugin.json、build.gradle、pyproject.toml、Cargo.toml 等），依慣例式提交推算建議版號；若有多個候選版號或跨檔版號不一致時透過 ask_question 供選擇，並以 MCP 工具 git_commit 精準提交。當使用者輸入 /github-flow-version 或提及「升版號」、「更新版號」、「bump version」時觸發。
---

# 語意化版號管理（Version Bump）

透過 `antigravity-github-flow_git` MCP 伺服器，依據語意化版本（Semantic Versioning / SemVer 2.0.0）規範在當前工作分支同步更新專案版號定義檔並建立精準提交（符合標準 GitHub Flow 單一主幹模型，不建立 `release/*` 分支）。

## 什麼時候觸發此技能？

1. 當使用者輸入 `/github-flow-version [vX.Y.Z]`。
2. 當使用者提及「升版號」、「更新版號」、「增加版號」、「bump version」時。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟：
  1. `掃描版號檔與分析提交紀錄`
  2. `確認目標語意化版號`
  3. `同步更新版號定義檔`
  4. `提交版號變更並收尾`
  於第一步平行設為 `in_progress`；若使用者已明確指定版號且僅有一個版本選項，可將第 2 步標為 `skipped`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行的實作步驟

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入工作區根目錄絕對路徑 `repoPath`。

### 步驟 0–1：一次探索（防越界檢查、版號掃描與 SemVer 分析）

1. 呼叫 `git_repo_status(repoPath)` 檢查工作區與分支狀態：
   - **防越界檢查**：若 `hasTrackedChanges === true`，**必須立即中止流程**，明確提示：「偵測到工作區尚有已追蹤檔案之未提交變更。更新版號前請先使用 `/github-flow-commit` 完成程式碼提交，避免既有修改混入版號提交。」（未追蹤檔案不阻擋。）
2. **掃描專案版號定義檔**：搜尋工作區根目錄與常見子目錄之版號檔並讀取現行版號：
   - Node.js / Antigravity 外掛：`package.json`（`version`）、`plugin.json`（`version`）
   - Android：`build.gradle` / `build.gradle.kts`（`versionName`）
   - Python：`pyproject.toml` / `setup.py`（`version`）
   - Rust：`Cargo.toml`（`version`）
   - iOS / macOS：`Info.plist` / `project.pbxproj`
3. **擷取提交歷史推算 SemVer 建議**：
   - 若在工作分支（非 `main`/`master`）：讀取 `git log origin/<defaultBranch>..HEAD --oneline`（無 remote 則 `git log <defaultBranch>..HEAD --oneline`）。
   - 若在 `main`/`master`：讀取 `git_repo_status` 回傳的 `untaggedCommits`（或 `git log HEAD -20 --oneline`）。
   - 依 SemVer 2.0.0 規則判定建議遞增層級：
     - 含 `BREAKING CHANGE`、`feat!:` 或 `fix!:` → **MAJOR**（`X+1.0.0`）
     - 含 `feat:` → **MINOR**（`X.Y+1.0`）
     - 僅含 `fix:`、`perf:`、`refactor:` → **PATCH**（`X.Y.Z+1`）
     - 僅含 `docs:`、`chore:`、`test:`、`style:`、`ci:` → 建議**維持原版號**（同時提供 PATCH 選項）

### 步驟 2：同回合確認目標語意化版號（`ask_question`）

> **同回合強制呼叫護欄（防停等）**：輸出前置表格／說明文字的**同一個回覆回合（Same Turn）內，必須立即附上 `ask_question` 工具呼叫**；嚴禁只條列各檔案現行版號或文字選項就結束回合等待使用者輸入「繼續」，亦嚴禁以純文字編號選項取代 `ask_question` 工具呼叫（若需更新 `update_steps` 可於同回合平行送出）。

1. **若使用者已明確指定版號**（例如 `/github-flow-version 1.2.0` 或 `/github-flow-version v1.2.0`）：
   - 驗證其符合 SemVer 格式（`X.Y.Z` 或含預發布標記），版號檔案內寫入純數字格式（去除前導 `v`），提交訊息使用 `vX.Y.Z`，直接進入步驟 3。
2. **若未手動指定版號**：
   - **多檔不一致與提問合併為同回合原子動作**：若偵測到多個版號檔且現行版號不一致（例如 `package.json` 為 `0.1.0`、`plugin.json` 為 `0.2.0`），在**同一個回覆回合（Same Turn）**內簡短條列各檔案現行版號並**立即呼叫 `ask_question` 工具**，以**最高有效版號**作為計算基準（選項內亦提供「僅對齊至目前最高版號」）。
   - **標準 `ask_question` 參數結構**（將依提交紀錄推算的建議版號放在第一個選項，嚴禁字面照抄 `<...>` 佔位符）：
     ```json
     {"questions":[{"question":"請選擇要更新的目標語意化版號（SemVer）：","options":["<建議版號>（MINOR — 依 feat 提交推算）","<次要候選版號>（PATCH — 錯誤修正遞增）","<主要候選版號>（MAJOR — 重大變更遞增）","維持原版號不變更"],"is_multi_select":false}]}
     ```
   - 若專案未偵測到任何常見版號檔，於同一回合呼叫 `ask_question` 詢問使用者要指定哪個檔案更新或取消操作。

### 步驟 3：同步更新版號定義檔並透過 MCP 精準提交

1. 若使用者選擇「維持原版號不變更」或取消：結束流程，不做任何修改。
2. 同步更新步驟 1 偵測到的所有版號定義檔（確保如 `package.json` 與 `plugin.json` 雙檔一致）。
3. **精準提交**：直接呼叫 MCP 工具 `git_commit`：
   ```text
   git_commit(
     repoPath: "<工作區根目錄絕對路徑>",
     message: "chore(release): bump version to v<X.Y.Z>\n\nGenerated-by: [目前模型名稱] ([思考等級])",
     files: [<僅列入本次實際修改的版號檔案相對路徑>]
   )
   ```
   （未註明模型名稱時預設 `Generated-by: Google Antigravity`。）
4. 向使用者回報更新後的版號、修改的檔案與提交 Hash。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 指令**：所有提交必須統一由 MCP 工具 `git_commit` 執行。
2. **嚴格禁止建立 `release/*` 分支**：標準 GitHub Flow 直接在當前分支更新版號後發 PR 合併回 `main`。
3. **嚴格禁止無差別全量暫存（`git add -A`）或越界提交其他程式碼變更**。
