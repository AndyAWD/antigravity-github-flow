# Pull Request（拉取請求）文件規範

本文件規範從工作分支向 `main` 主分支發起或更新 Pull Request 時的文件結構、版本檢查與驗證流程。

## 1. 發起前檢查

1. **分支與工作區檢查**：
   - 確認當前位於非 `main`／`master` 的工作分支。
   - 確認所有已追蹤變更皆已完成提交（工作區乾淨）。
2. **語意化版本（Semantic Versioning）檢查**：
   - 掃描專案常見版號定義檔：`package.json`、`plugin.json`、`build.gradle`、`build.gradle.kts`、`pyproject.toml`、`Cargo.toml`、`Info.plist` 等。
   - 比對 `origin/<defaultBranch>..HEAD`（無遠端則 `<defaultBranch>..HEAD`），判斷本分支是否已更新版號檔，以及多檔版號是否一致。
   - 若存在版號檔且尚未更新或跨檔不一致，依語意化版本 2.0.0 規則推算建議版號：
     - 含 `BREAKING CHANGE`、`feat!:` 或 `fix!:` → MAJOR（`X+1.0.0`）
     - 含 `feat:` → MINOR（`X.Y+1.0`）
     - 僅含 `fix:`、`perf:`、`refactor:` → PATCH（`X.Y.Z+1`）
     - 僅含 `docs:`、`chore:`、`test:`、`style:`、`ci:` → 建議維持原版號（另供 PATCH 選項）
   - 若使用者同意升版號或對齊，先在**當前工作分支**（不建立 `release/*` 分支）同步寫入不含前導 `v` 的版號，並單獨提交：
     ```text
     chore(release): bump version to v<X.Y.Z>

     Generated-by: <模型名稱> (<思考等級>)
     ```

## 2. 語系選擇與標準範本

向使用者確認 PR 說明偏好語系；若環境無互動提問工具或未指定，預設使用**繁體中文**：

| 語系 | 參數值 | 範本檔案 |
| :--- | :--- | :--- |
| 繁體中文 | `zh-TW` | [PULL_REQUEST_TEMPLATE.md](./PULL_REQUEST_TEMPLATE.md) |
| 英文 | `en` | [PULL_REQUEST_TEMPLATE.en.md](./PULL_REQUEST_TEMPLATE.en.md) |
| 中英雙語對照 | `bilingual` | [PULL_REQUEST_TEMPLATE.bilingual.md](./PULL_REQUEST_TEMPLATE.bilingual.md) |

## 3. 6 大標準區塊結構

產出內容必須依序保留對應語系的全部 6 個 `## ` 標題：

1. `## 修改目的` / `## Purpose` / `## Purpose / 修改目的`
2. `## 變更摘要` / `## Summary of Changes` / `## Summary of Changes / 變更摘要`
3. `## 變更類型` / `## Type of Change` / `## Type of Change / 變更類型`
4. `## 受影響元件` / `## Affected Components` / `## Affected Components / 受影響元件`
5. `## 測試與驗證` / `## Testing & Verification` / `## Testing & Verification / 測試與驗證`
6. `## 提交前檢查清單` / `## Pre-submission Checklist` / `## Pre-submission Checklist / 提交前檢查清單`

## 4. 撰寫與檢核規範

- **嚴格禁止 Emoji**：標題與內文皆不得出現任何表情符號，維持純文字專業風格。
- **變更類型必填**：在「變更類型 / Type of Change」區塊至少勾選一項（將 `- [ ]` 改為 `- [x]`）。
- **清除範本註解與佔位符**：填入實際修改內容、測試步驟與驗證結果；清除不再需要的 HTML 提示註解，並確保無殘留 `{{...}}`。
- **標題建議**：可沿用對應變更類型與繁中／英文簡明摘要（例如 `feat(remote): 新增遠端規範技能`）。
- **自我驗證與寫入協作**：
  1. 先依 [github-plugin-bridge.md](./github-plugin-bridge.md) 執行 `node scripts/validate-docs.js preflight --repo <工作區根目錄>` 確認官方 `github` 外掛與分支狀態（未就緒走雙軌降級）。
  2. 將擬定內文寫入暫存檔後執行驗證，必須確認 `valid: true`（結束碼 `0`）：
     ```bash
     node scripts/validate-docs.js pr --lang zh-TW --file /tmp/pr-body.md
     ```
     將 `--lang` 替換為 `zh-TW`、`en`、`bilingual` 或 `auto`。
  3. 向使用者完整呈現標題、目標分支、內文與預計指令，取得明確確認後才呼叫官方 `gh` 寫入（`gh pr create --body-file /tmp/pr-body.md` 或 `gh pr edit --body-file /tmp/pr-body.md`；遇 GraphQL `HTTP 403` 時依 [github-plugin-bridge.md](./github-plugin-bridge.md) 改用 REST API），完成後回報 PR 網址。
