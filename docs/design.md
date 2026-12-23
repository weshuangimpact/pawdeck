# 設計說明

主程式（`src/main`）是狀態的唯一來源，管理設定、分頁、終端機、hook 伺服器與寄信。畫面（`src/renderer`）只顯示快照並送出動作。`src/shared` 是共用型別與純函式。

## 狀態怎麼來的

1. PawDeck 啟動每一格時，在該格的環境變數放入 `PAWDECK_SLOT`、連接埠與一次性 token。
2. Claude Code 觸發 hook 時執行 `relay.ps1`，把事件 JSON 送到只聽 127.0.0.1 的伺服器。沒有 `PAWDECK_SLOT` 就立即結束；任何錯誤都回傳 0，不影響 Claude Code。
3. 用量由 status line 小程式（`native/statusline.cs`）轉送。已有自己的 status line 時會包起來，原輸出不變。

事件格式範例在 `docs/hook_samples/`，信件範例是 `docs/sample_mail_*.html`，都是虛構內容。

| 決定 | 理由 |
|---|---|
| 除了基本 hook，另外登記 `StopFailure`、`Interrupt` | API 錯誤與按 Esc 不會觸發 `Stop`，少了它們會一直停在「工作中」 |
| `SessionEnd` 用同步 hook，其他用非同步 | Claude Code 結束時會連帶結束非同步 hook，否則狀態永遠不會變成「已結束」 |
| 以 relay 的啟動時間排序事件 | 非同步 hook 抵達的順序不等於發生的順序 |
| agent 在格子裡自己執行的 `claude -p` 不列入 | 否則會誤判那一格已完成 |
| status line 用 C# 小程式 | PowerShell 啟動太慢；小程式中位數低於 150 毫秒 |
| 信件內容一律用 agent 原文 | 摘要可能遺漏，也會多用額度 |

## 心跳與失聯

- 看門狗是獨立的無視窗程序，只看 `heartbeat.json`。它累計自己醒著的時間，電腦休眠不會誤報。
- SMTP 密碼經由 stdin 交給看門狗，只留在記憶體，不寫檔、不放命令列或環境變數。
- 每個事件有遞增序號。跳號後等 15 秒仍沒補到才算遺失。它只能發現「腳本有執行但沒送到」，hook 完全沒執行時由「hooks 沒接上」與「久無動靜」補位。

## 資源監控

- 每格的 CPU 是佔整台電腦的比例，記憶體是私有工作集，與工作管理員的「處理程序」頁相同。
- 兩次取樣之間啟動又結束的行程抓不到，每格 CPU 可能略為低估。
- 監控模組沒有任何能關閉格子的功能，並有測試檢查。

## 阿財與自訂造型

- 問阿財只有 Read／Glob／Grep 與自帶的唯讀 Office 讀取工具，沒有 shell。
- 自訂造型是純資料：數值超出範圍會夾回，不認得的名稱整份拒絕，SVG 用嚴格白名單。不會執行模型產生的程式碼。
- 去背在本機以邊緣顏色處理，照片不會送出。

### 造型包格式

內建造型在 `%APPDATA%\PawDeck\pets\acai\`（「設定 → 阿財 → 開啟造型包資料夾」）。

- `pet.json`：名稱、尺寸、各動作的時間與參數。保留既有的動作名稱即可更換外觀。
- `acai.svg`：分部位的向量圖，依 `pet.json` 對各部位做動畫。動作裡也可以用 `frames` 指定 PNG 清單，改用逐格動畫。
- 改成自己的造型時請刪掉 `pet.json` 的 `builtin` 欄位，否則更新內建造型時會被覆蓋。

## 從 AgentDeck 升級

`src/main/legacy.ts` 在 Electron 就緒前複製舊資料並逐檔比對雜湊，`config.json` 放最後，因此中途失敗可以重試。`Local State` 含 SMTP 密碼的加密金鑰，必須在 Chromium 讀取前就定位。AgentDeck 還在執行時不會搬移。
