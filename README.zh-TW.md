# PawDeck

[English](README.md) | **繁體中文**

在一個 Windows 視窗裡同時管理多個 Claude Code agent：每格都是真正的 PowerShell，一眼看出誰在工作、誰在等你，做完會通知。

> **目前為 Beta 版**，介面只有**繁體中文**。
> PawDeck 是非官方工具，與 Anthropic 沒有隸屬或背書關係。

![PawDeck 主畫面：四格 agent 與狀態燈](docs/screenshots/main.png)

*所有截圖都是虛構的示範專案。*

## 下載

**[下載最新版](https://github.com/weshuangimpact/pawdeck/releases)**，取得 `PawDeck-Setup-<版本>.exe`。

系統需求：

- Windows 10 或 11，64 位元（x64）
- 已安裝並登入 [Claude Code](https://code.claude.com/docs)（PowerShell 裡可以執行 `claude`）

## 安裝

1. 執行安裝檔。只裝給目前使用者，不需要系統管理員權限。
2. **安裝檔未經程式碼簽章**，Windows SmartScreen 很可能會警告。請先核對檔案（見下），再按「其他資訊 → 仍要執行」。
3. 核對方式：比對檔案的 SHA-256 與發佈頁的 `SHA256SUMS.txt`：

   ```powershell
   Get-FileHash .\PawDeck-Setup-1.1.0.exe -Algorithm SHA256
   ```

   數值不同就不要執行。

**從 AgentDeck（舊名稱）升級**：先從系統匣結束 AgentDeck，再安裝並開啟 PawDeck。設定、分頁、通知、活動紀錄與自訂造型會自動複製過來，舊資料夾保留不動。確認沒問題後再解除安裝 AgentDeck。

## 首次設定

首頁會帶你完成四個步驟：

1. **Claude 帳號**：顯示登入狀態。需要登入時會執行官方的 `claude auth login`，由你在瀏覽器完成。
2. **工作根目錄**：新任務的資料夾會建在這裡。
3. **Hooks 與 status line**：讓 PawDeck 知道每個 agent 的狀態（[會改什麼](#pawdeck-會對你的電腦做什麼)）。
4. **Email 通知**：選用。填自己的 SMTP，或按「我不需要 Email」。

安裝 hooks 前就開著的 agent 要重新啟動才會被偵測到。

![首次使用](docs/screenshots/first-run.png)

## 功能

- **多分頁多格終端機**：每個分頁最多 16 格，都是真正的終端機。改格數時 agent 照常執行，重開後完整還原。
- **狀態燈**：藍＝工作中、綠＝等你回覆、橘＝等待授權、紫＝久無動靜。
- **Email 通知**：做完一輪或需要你處理時寄信，內容是 agent 的原文，不是摘要。可設定勿擾時段。
- **用量與硬體監控**：Claude 的 5 小時與每週用量、CPU、記憶體、磁碟，以及每一格的負擔。只會提醒，不會自動關閉任何格子。
- **心跳與失聯偵測**：PawDeck 自己異常中止時，獨立的看門狗會寄信通知，重開後可逐格續接。
- **阿財**：會走到需要你處理的那一格旁邊，也負責收通知、回答你過去做過什麼，還可以換成自訂造型。

![首頁](docs/screenshots/home.png)

![阿財的動作](docs/screenshots/acai.png)

## PawDeck 會對你的電腦做什麼

| 項目 | 說明 |
|---|---|
| `~/.claude/settings.json` | 按下「安裝」後才會加入 hooks 並包裝 status line。會先在同一資料夾備份（`settings.json.pawdeck-bak-…`），原本的 status line 照常運作，可一鍵移除。在 PawDeck 以外開的 agent 不受影響，hook 會立即結束 |
| `%APPDATA%\PawDeck` | 設定、活動紀錄、通知、自訂造型、紀錄檔與 hook 腳本 |
| 開機自動啟動 | 選用，預設關閉 |
| 防止睡眠 | 選用，預設開啟，只在有 agent 工作中時生效，螢幕仍會關閉 |
| 背景程序 | 看門狗與資源讀取小程式，PawDeck 結束時一起結束 |

### 完整解除安裝

1. **先**在 PawDeck 的「設定 → Hooks」按「移除 hooks」。
2. 從 Windows「設定 → 應用程式」解除安裝 PawDeck。
3. 不需要保留資料的話，刪除 `%APPDATA%\PawDeck`。

忘了第 1 步：`~/.claude/settings.json` 裡指令含 `PAWDECK_SLOT` 或 `pawdeck-status.exe` 的項目就是 PawDeck 的，可以手動刪除。

## 隱私

- 沒有遙測，也沒有 PawDeck 伺服器。設定與紀錄存在你的電腦；通知信經由你設定的 SMTP 寄出，agent 與「問阿財」會使用 Claude。
- 不會要求、儲存或讀取你的 Claude 密碼與憑證檔，只執行 `claude auth status`。
- Email 只經由你自己設定的 SMTP 寄出，SMTP 密碼以 Windows DPAPI 加密。
- 「問阿財」與自訂造型會用**你自己的 Claude Code 帳號，並消耗你的用量**。問阿財只能讀檔，沒有修改檔案的工具。
- 自訂造型上傳的照片只存在你的電腦，不會送給模型。

## 安全提醒

權限模式選「**略過所有權限**」時，agent 會不經詢問就執行任何指令、修改或刪除檔案，也可能把資料傳到網路上。只建議用在可以整個丟掉的環境。PawDeck 會要求再次確認並持續顯示紅字，但擋不住 agent 之後做的事。

## 已知限制

以下項目**還沒有真人實測過**：

- 在乾淨的電腦上安裝
- 在格子裡用注音輸入法打字、把檔案拖曳到格子
- 真實的 Gmail 寄信（測試用的是本機假 SMTP）
- 電腦真的睡眠再喚醒（測試是模擬系統事件）、登入 Windows 後自動啟動
- 多螢幕、筆電使用電池時的電量顯示
- 系統匣圖示、工作列數字與 Windows 桌面通知的實際外觀
- 從首頁登入或切換真實的 Claude 帳號
- 用量數字是否與 Claude Code 的 `/usage` 一致

**測試尚未重跑完**（1.1.0 最終安裝檔）：

- 效能測試沒有重跑完：硬體監控本身的負擔、status line 小程式的執行時間，都還沒對最終版重新量測。心跳與失聯偵測的測試已重跑並通過。
- 阿財的測試項目都通過，但最後關閉程式時卡住：視窗與所有終端機已結束，PawDeck 主程式卻沒有退出。發生過一次，原因還沒查明，不確定一般使用時會不會遇到。如果關閉後無法再開啟 PawDeck，請在工作管理員結束殘留的 `PawDeck.exe`。

設計上的限制：

- 電腦關機或睡眠時，本機沒有任何程式能寄信，只能在下次開啟 PawDeck 時補通知。
- 「久無動靜」不代表 agent 當掉，長時間編譯也會這樣。
- 不顯示 CPU 溫度，因為一般權限讀不到可靠數字。

遇到問題請[回報](https://github.com/weshuangimpact/pawdeck/issues)。

## 從原始碼建置

需要 Windows、Node.js 22 以上，以及 Windows 內建的 .NET Framework 編譯器。

```powershell
npm install
npm run build       # 同時編譯兩個小程式
npm test            # 單元與整合測試
npm run dist        # 安裝檔在 release\
npm run test:e2e    # 對打包版實測，部分項目會真的執行 claude，用到少量額度
```

運作方式與設計理由見 [docs/design.md](docs/design.md)，參與開發見 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 授權

Copyright 2026 WesmartAI Co., Ltd.（可信智慧整合有限公司，[wesmartai.net](https://wesmartai.net)）

以 [Apache License 2.0](LICENSE) 授權，另見 [NOTICE](NOTICE) 與 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

Claude 與 Claude Code 是 Anthropic 的商標。PawDeck 是獨立的非官方專案，與 Anthropic 沒有隸屬或背書關係。
