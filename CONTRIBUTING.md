# Contributing / 參與開發

- 先開 issue 討論較大的改動。Please open an issue before large changes.
- 送出前執行 `npm run typecheck` 與 `npm test`；動到畫面或流程時，請加跑 `npm run dist` 與 `npm run test:e2e`。
- 測試一律使用獨立資料夾與螢幕外視窗，不可碰到使用者真正的 `~/.claude/settings.json` 與 `%APPDATA%\PawDeck`。
- 不可要求、儲存或傳送 Claude 帳號密碼。狀態變化與通知不可搶焦點。hook 的任何錯誤都要 `exit 0`。
- 新增隨程式散佈的套件後，執行 `node scripts/notices.mjs` 更新第三方聲明。只接受寬鬆授權（MIT、BSD、ISC、Apache-2.0 等）。
- 截圖與測試資料只能用虛構內容（`node scripts/demo_shots.mjs`）。
- 貢獻的內容以 Apache License 2.0 授權。Contributions are licensed under Apache-2.0.
