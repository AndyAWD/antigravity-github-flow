---
name: github-flow-github-release
description: 專為 GitHub Release 設計的雙語發布說明（Release Notes）生成與管理技能。自動比對 Git 提交歷史，嚴格依照外掛標準雙語範本產生變更日誌（Changelog），並支援透過 MCP 工具 gh_release 檢視、列舉、建立與編輯線上 Release。當使用者輸入 /github-flow-github-release 或提及「建立 Release」、「更新 Release」、「修改 Release Notes」、「產生 Release Notes」時觸發。
---

# 建立與管理 GitHub Release

透過 `antigravity-github-flow_git` MCP 伺服器在 GitHub 上檢視、建立或編輯 Release，並嚴格依照外掛標準雙語範本彙整中英文發布說明（Release Notes）。

## 觸發規則

一旦本技能被載入即視為觸發，強制忽略後續字面比對，直接進入步驟 0。
常見觸發情境：
1. 使用者輸入斜線指令（Slash Command）：`/github-flow-github-release`。
2. 使用者提及「幫我建立 release」、「發布版本」、「產生 Release Notes」、「更新 Release」、「修改 Release Notes」等語意。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟（`檢查狀態與確認版本標籤`、`擷取並分類提交歷史`、`產出標準雙語發布說明`、`確認並發布或更新 Release`），於第一步平行設為 `in_progress`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行的實作步驟

所有 MCP 工具皆呼叫 `antigravity-github-flow_git` 伺服器，並傳入使用者目標儲存庫根目錄絕對路徑 `repoPath`。

### 步驟 0–1：一次探索、確認版本號與判斷模式（建立 / 編輯）

1. 平行呼叫 `git_fetch(repoPath)`（若有遠端）、`git_repo_status(repoPath)` 與 `gh_release(repoPath, action: "auth-status")`。
2. 若需確認既有 Release 狀態或參考前版格式，一律呼叫 `gh_release(repoPath, action: "view", tag: "<版本號>")` 或 `gh_release(repoPath, action: "list")`。
   - **禁止終端直呼 `gh`**：嚴禁透過 `run_command` 直接執行 `gh release view`、`gh release edit` 或 `gh release create`，避免沙盒環境下的 TLS 憑證驗證失敗。
3. **防越界檢查（依模式區分）**：
   - 若為「建立新 Release（`create`）」：當 `hasTrackedChanges === true` 時，立即中止並提示先使用 `/github-flow-commit` 完成提交流程（未追蹤檔案不阻擋）。
   - 若目標標籤已存在線上 Release，或使用者明確要求「更新／修改／重寫既有 Release（`edit`）」：直接進入編輯更新路徑，**不因工作區存在未提交檔案而阻擋**。
4. **防範比對退化機制**：`git_repo_status` 會回傳 `latestTag`、`headIsTagged` 與 `previousTag`（當 `HEAD` 已被標記本次標籤時，自動取 `HEAD^` 之前的標籤作為 `previousTag`）。
5. 若使用者未明確指定目標版本號，在**同一個回覆回合（Same Turn）**內簡短列出參考版本（`latestTag` 或 `package.json`/`plugin.json` 的 `version`）並**立即呼叫 `ask_question` 工具**向使用者確認目標標籤（嚴禁只輸出文字詢問版本號就結束回合等待「繼續」，亦嚴禁以純文字選項取代 `ask_question`）：
   ```json
   {"questions":[{"question":"請選擇本次 GitHub Release 的目標版本標籤：","options":["<建議版本標籤，例如 latestTag 或 vX.Y.Z>","<次要候選標籤>","取消發布操作"],"is_multi_select":false}]}
   ```

### 步驟 2：擷取與摘要分類 Git 提交歷史

1. 從 `git_repo_status` 的 `originUrl` 解析 `<owner>/<repo>`。
2. 執行唯讀查詢 `git log <previousTag>..HEAD --no-merges --format="%h|%s|%an"`（若為初始版本則為 `git log HEAD --no-merges --format="%h|%s|%an"`，若需確認遠端作者帳號可補充查詢近期合併或遠端資訊）。
3. 依慣例式提交（Conventional Commits）前綴歸類，並將每筆提交**摘要改寫**為清楚、人讀友善的英文與繁體中文句子：
   - `feat:` → `Feat` / `新功能`
   - `fix:` → `Fix` / `修正`
   - `refactor:` → `Refactor` / `重構`
   - `perf:` → `Perf` / `效能`
   - `style:` → `Style` / `樣式`
   - `test:` → `Test` / `測試`
   - `docs:` → `Docs` / `文件`
   - `chore:` → `Chore` / `雜項`
4. **摘要改寫要求**：
   - 必須移除裸 Commit SHA（如 `` `c62d6e9` ``）與原始慣例式前綴（如 `feat(statusline):`、`fix(mcp):`），僅保留改寫後的自然語言描述。
   - 同一類別若有多筆相關提交，可依類別條列或適當彙整，每條皆須附上作者 GitHub 帳號（`@<username>`）。

### 步驟 3：依逐字鎖定範本產出雙語發布說明

外掛原始範本位於外掛根目錄 [RELEASE.template.md](../../templates/RELEASE.template.md)（非使用者目標專案工作區內）。為確保跨模型一致性，產出內容必須嚴格遵守以下逐字鎖定骨架：

```markdown
### What's Changed

#### English

- **Feat:** <英文功能摘要> by @<GitHub帳號>
- **Fix:** <英文修正摘要> by @<GitHub帳號>

#### 繁體中文

- **新功能:** <對應繁體中文功能摘要> by @<GitHub帳號>
- **修正:** <對應繁體中文修正摘要> by @<GitHub帳號>

**Full Changelog**: https://github.com/<owner>/<repo>/compare/<previousTag>...<本次版本號>
```

> 警告：禁止字面照抄 `<...>` 或 `{{...}}` 佔位符，必須全部替換為本次發布的真實內容；若為初始發布沒有 `previousTag`，最後一行改為 `**Full Changelog**: https://github.com/<owner>/<repo>/commits/<本次版本號>`。

**7 條嚴格格式護欄（違反任一條皆會被 MCP 拒絕寫入）**：
1. 區塊標題必須逐字為 `### What's Changed`、`#### English`、`#### 繁體中文`（禁止改寫為 `## What's Changed (English)`、`## 變更內容（繁體中文）`，亦禁止插入 `---` 分隔線）。
2. 必須維持扁平清單 `- **<類別>:** <摘要> by @<GitHub帳號>`（禁止將 `**Feat:**` 或 `**新功能:**` 拆成獨立一行粗體小標題段落）。
3. 禁止在項目開頭或類別後保留裸 Commit SHA（如 `` `c62d6e9` ``）或原始慣例式提交前綴（如 `feat(scope):`）。
4. 英文與繁體中文段落的作者標註一律使用 `by @<GitHub帳號>`（禁止改為 `— @<帳號>`）。
5. 嚴格禁止任何 Emoji 表情符號，保持純文字專業風格。
6. 僅保留本次發布實際包含的類別，且 `#### English` 與 `#### 繁體中文` 條目必須數量與語意對稱。
7. 必須包含文末 `**Full Changelog**: https://github.com/...` 行。

**審閱前自我檢查點**：呈現給使用者前，請逐項核對標題層級（`###` / `####`）、無 `---`、無 Commit SHA、無 `feat(...):`、無 `— @`、無 Emoji、無殘留佔位符，且中英文條目對稱。

### 步驟 4：審閱確認與透過 `gh_release` 發布或更新

1. 先將擬定的 Tag、Title 與完整雙語發布說明呈現在對話中供使用者審閱。
2. 取得使用者確認且步驟 1 查得 `gh` 已登入（`authenticated === true`）時：
   - **建立新 Release**：呼叫 `gh_release(repoPath, action: "create", tag: "<版本號>", title: "<版本號>", notes: "<發布說明內容>")`。
   - **編輯既有 Release**：呼叫 `gh_release(repoPath, action: "edit", tag: "<版本號>", title: "<版本號>", notes: "<發布說明內容>")`。
3. **格式攔截自癒處理**：若 MCP 回傳 `success: false` 且 `code: "INVALID_RELEASE_NOTES_FORMAT"`，必須逐項依回傳的 `issues` 與 `expectedTemplate` 修正發布說明後重新呈現／重試；唯有使用者明確要求使用非標準格式時，才可額外傳入 `allowCustomFormat: true`。
4. 若未安裝或未登入 `gh`，提供產出的 Markdown 文本供使用者手動複製發布。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止透過 `run_command` 直接執行 `gh release` 指令**：所有 GitHub Release 查詢、建立與編輯一律經由 `antigravity-github-flow_git` MCP 工具 `gh_release` 執行。
2. **嚴格禁止執行原生 `git commit` 或檔案暫存指令**。
3. **嚴格禁止跨技能越界代理**。
