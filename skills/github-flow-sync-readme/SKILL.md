---
name: github-flow-sync-readme
description: 專為 Google Antigravity 外掛程式設計的說明文件智慧同步技能。自動比對專案結構，依據標準規範智慧分流執行「全新建立」、「增量更新」或「結構重構」雙語說明文件（README.md 與 README.zh-TW.md）。當使用者輸入 /github-flow-sync-readme 或提及「同步說明文件」、「同步 README」、「建立 README」、「重構 README」時觸發。
---

# 說明文件智慧同步（sync-readme）

本技能專門為 Google Antigravity 外掛程式（Plugin）提供生命週期完整覆蓋的說明文件（README）智慧同步機制。具備自動分析工作區狀態能力，智慧分流執行「全新建立」、「增量更新」或「結構重構」。

## 觸發時機

當符合以下任一條件時觸發本技能：
1. 使用者輸入斜線指令（Slash Command）：`/github-flow-sync-readme`。
2. 使用者提及「同步說明文件」、「同步 README」、「建立 README」、「重構 README」、「維護說明文件」等字眼。

## 進度清單規範（update_steps）

- **開始前**：若當前環境支援 `update_steps` 工具，建立 4 個簡短繁體中文步驟（`探索外掛結構與技能清單`、`判定文件同步模式`、`撰寫或更新雙語 README`、`檢查結果並收尾`），於第一步平行設為 `in_progress`。
- **強制收尾**：輸出最終回覆前，必須呼叫一次 `update_steps` 將所有完成步驟標為 `done`。
- **舊環境相容**：無 `update_steps` 時改以一句話白話文進度回報。

## 執行流程

### 步驟 1：探索與分析工作區結構

1. 檢查工作區根目錄是否存在 `plugin.json` 與 `package.json`：讀取 `name`、`displayName`、`version` 與 `description`。
2. 獲取遠端 Git 儲存庫網址（可透過 `git_repo_status` 取得 `originUrl` 或預設 `https://github.com/<username>/<plugin-name>`）。
3. 掃描 `skills/` 目錄：讀取各子目錄 `SKILL.md` 的 YAML Frontmatter（`name` 與 `description`）與核心流程。
4. 掃描其他自訂擴充元件（若有）：檢查 `agents/`、`assets/`、`mcp_config.json`、`scripts/mcp/`、`hooks.json`（及選用的 `hooks/` 輔助腳本）、`rules/`、`templates/`。
5. 檢查根目錄是否已存在 `README.md` 與 `README.zh-TW.md`。

### 步驟 2：智慧判定執行模式（三態自動分流）

- **模式一：全新建立（Create Mode）**：不存在 `README.md` 或 `README.zh-TW.md`，或明確指示建立 → 依 9 大標準章節從零建立對稱雙語文件。
- **模式二：增量更新（Update Mode）**：已具備標準 9 大章節且未指示重構 → 保留既有專案精神與客製化段落，僅更新目錄樹狀圖、元件說明、技能清單與版本號。
- **模式三：結構重構（Refactor Mode）**：現有文件格式非標準或明確提示重構 → 保留有效資訊重新映射至 9 大標準章節並補齊對稱雙語版本。

### 步驟 3：確認並規劃 9 大標準章節架構

1. **第一行標題**：`# <專案名稱>`
2. **語言導覽切換**：
   - `README.md`：`English | [繁體中文](README.zh-TW.md)`
   - `README.zh-TW.md`：`[English](README.md) | 繁體中文`
3. **專案簡介**：概述核心價值，註明支援 Antigravity 命令列介面（Command-Line Interface）（`agy`）、Antigravity 整合開發環境（Integrated Development Environment）以及 Antigravity 2.0 桌面應用程式。
4. **如何安裝**：獨立程式碼區塊 `agy plugin install https://github.com/<owner>/<repo>`。
5. **特色亮點**：條列 4 至 6 項核心優勢。
6. **如何管理與切換外掛程式**：每一行指令使用縮排獨立單行程式碼區塊搭配清單圓點 `• `（含空行確保 GitHub 獨立複製按鈕正常渲染）：`agy plugin list`、`agy plugin enable <plugin-name>`、`agy plugin disable <plugin-name>`、`agy plugin uninstall <plugin-name>`。
7. **專案資料夾目錄**：乾淨直觀的 ASCII 樹狀圖。
8. **指令功能說明**：針對每個技能條列說明，包含獨立單行指令區塊（預設使用 **`/<skill-name>`**，與 `SKILL.md` 的 `name` 及資料夾名稱一致；跨外掛同名消歧時支援 **`/<plugin-name>:<skill-name>`**）、使用情境、運作流程與參數範例。
9. **授權條款**：標示 MIT 等授權資訊。

### 步驟 4：執行撰寫或更新雙語檔案

範本檔案位於外掛根目錄 `templates/`（相對於本 `SKILL.md` 為 `../../templates/`，非使用者目標專案工作區）：
1. 參考 [README.template.md](../../templates/README.template.md) 產出或更新目標專案的 `README.md`。
2. 參考 [README.zh-TW.template.md](../../templates/README.zh-TW.template.md) 產出或更新目標專案的 `README.zh-TW.md`。
3. 繁體中文規範檢驗：台灣慣用詞彙、專有名詞首次出現採「中文譯名（英文完整原文）」格式、程度詞附具體基準。

### 步驟 5：總結報告

向使用者回報執行模式與更新檔案清單；若需進行 Git 提交，明確指引使用者執行 `/github-flow-commit`。

## 嚴格禁止事項（Anti-patterns）

1. **嚴格禁止執行原生 `git commit` 或自動提交檔案**。
2. **嚴格禁止跨技能越界代理提交**：必須指引使用者使用 `/github-flow-commit`。
