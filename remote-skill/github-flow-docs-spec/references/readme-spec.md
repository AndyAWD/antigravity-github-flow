# 雙語 README 說明文件規範

本文件規範全新建立、增量更新或結構重構雙語說明文件（`README.md` 與 `README.zh-TW.md`）時的執行模式與章節結構。

## 1. 範本檔案

- 英文範本：[README.template.md](./README.template.md)
- 繁體中文範本：[README.zh-TW.template.md](./README.zh-TW.template.md)

## 2. 智慧判定執行模式（三態分流）

1. **全新建立（Create Mode）**：根目錄不存在 `README.md` 或 `README.zh-TW.md`，或使用者明確要求新建 → 依 9 大標準章節從零建立對稱雙語文件。
2. **增量更新（Update Mode）**：已具備標準 9 大章節且未要求重構 → 保留既有專案精神與客製化段落，僅更新目錄樹狀圖、元件說明、技能／指令清單與版本資訊。
3. **結構重構（Refactor Mode）**：現有文件結構非標準或明確要求重構 → 保留所有有效資訊，重新映射至 9 大標準章節並補齊對稱雙語版本。

## 3. 9 大標準章節架構（Antigravity 外掛專案）

1. **第一行標題**：`# <專案名稱>`
2. **語言導覽切換**：
   - `README.md`：`English | [繁體中文](README.zh-TW.md)`
   - `README.zh-TW.md`：`[English](README.md) | 繁體中文`
3. **專案簡介**：概述核心價值與支援平台（如 Antigravity 命令列介面（Command-Line Interface）（`agy`）、Antigravity 整合開發環境（Integrated Development Environment）及 Antigravity 2.0 桌面應用程式）。
4. **如何安裝**：獨立程式碼區塊，例如 `agy plugin install https://github.com/<owner>/<repo>`。
5. **特色亮點**：條列 4 至 6 項核心優勢。
6. **如何管理與切換外掛程式**：每一行指令使用縮排獨立單行程式碼區塊搭配清單圓點 `• `（含空行確保 GitHub 獨立複製按鈕正常渲染）：`agy plugin list`、`agy plugin enable <plugin-name>`、`agy plugin disable <plugin-name>`、`agy plugin uninstall <plugin-name>`。
7. **專案資料夾目錄**：乾淨直觀的 ASCII 樹狀圖，反映實際檔案結構。
8. **指令功能說明**：針對每個技能條列說明，含獨立單行指令區塊（`/<skill-name>`，同名消歧時可標註 `/<plugin-name>:<skill-name>`）、使用情境、運作流程與選用參數範例。
9. **授權條款**：標示授權類型（例如 MIT）並連結 `LICENSE` 檔案。

## 4. 非外掛專案彈性調整原則

若目標儲存庫並非 Google Antigravity 外掛專案：

- **保留**：語言導覽切換、中英文雙語對稱結構、ASCII 專案目錄樹狀圖、清楚的使用步驟與授權資訊。
- **依實際架構調整**：將「如何安裝」、「如何管理與切換外掛程式」與「指令功能說明」替換為該專案實際的安裝、設定與執行指令（不得硬塞無關的 `agy plugin` 指令）。

## 5. 繁體中文品質檢核

- 採用台灣慣用詞彙（軟體、程式、資料、檔案、網路、伺服器、資料庫、函式、參數、變數、元件、設定、執行、建置）。
- 專有名詞首次出現具通行中文譯名時使用「中文譯名（英文完整原文）」格式，後續僅使用中文譯名。
- 程度詞須附具體數量、基準或可觀察行為，避免空泛形容。
- 更新完成後回報執行模式與異動檔案清單；如需提交，依「Commit 訊息規範」產生訊息。
