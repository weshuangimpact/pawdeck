// 打包版：首頁（驗收 24 a–d）。用假的 claude 模擬登入，不會動到真的帳號
import { fakeSmtp, hookVia, join, launch, mkdirSync, readJson, sandbox, sleep, suite, until, writeFileSync } from './lib.mjs'
const t = suite('首頁'), box = sandbox(), mail = await fakeSmtp(), bin = join(box.dir, 'bin'), OUT = '{"loggedIn":false}', IN = '{"loggedIn":true,"email":"test@example.com","subscriptionType":"max"}'
mkdirSync(bin); writeFileSync(join(bin, 'status.json'), OUT)
writeFileSync(join(bin, 'claude.cmd'), ['@echo off', 'if "%1 %2"=="auth status" (type "%~dp0status.json" & exit /b 0)', 'if "%1 %2"=="auth login" goto login', 'echo ARGS[%*] CWD[%CD%]', 'exit /b 0', ':login', 'echo FAKE-LOGIN', ':wait', 'if exist "%~dp0cancel" (del "%~dp0cancel" & exit /b 1)', 'if exist "%~dp0go" (del "%~dp0go" & copy /y "%~dp0in.json" "%~dp0status.json" >nul & exit /b 0)', 'ping -n 2 127.0.0.1 >nul', 'goto wait'].join('\r\n'))
writeFileSync(join(bin, 'in.json'), IN)
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH'), env = { [pathKey]: `${bin};${process.env[pathKey]}`, PAWDECK_MAIL_GAP: '100' }
let d = await launch(box, env)
const state = (id) => d.page.getAttribute(`[data-step=${id}]`, 'data-state'), info = (id) => d.page.textContent(`[data-step=${id}]`), at = (sel) => d.page.locator(sel).count(), home = () => at('[data-test=home]')
const becomes = (id, s = 'done') => until(`${id} → ${s}`, async () => (await state(id)) === s, 20000)

await becomes('account', 'need'); let s = await d.snap()
t.ok((await home()) === 1 && s.tabs.length === 0 && (await at('.backdrop')) === 0, '全新安裝：直接顯示首頁、0 個分頁、沒有另外跳出精靈')
t.ok((await Promise.all(['account', 'root', 'hooks', 'mail'].map(state))).every((x) => x === 'need') && (await at('[data-step=account].urgent')) === 1 && (await d.page.locator('[data-step]').first().getAttribute('data-step')) === 'account', '四項都顯示「需要處理」，未登入排第一且醒目')
t.ok((await at('.home input[type=password]')) === 0, '首頁沒有任何密碼欄位'); t.ok((await d.page.textContent('[data-test=overview]')).includes('還沒有任何 agent') && (await d.page.textContent('[data-test=home-usage]')).includes('尚無用量資料'), '沒有 agent、沒有用量時的空狀態')
await d.page.screenshot({ path: 'test-results/screenshot_home_start.png' })
// 登入：先失敗一次，再成功
await d.page.click('[data-test=login]'); await until('登入終端機', async () => (await d.text('login')).includes('FAKE-LOGIN')); t.ok((await d.snap()).tabs.length === 0, '「登入」在首頁內嵌的小終端機執行官方指令，不佔分頁')
writeFileSync(join(bin, 'cancel'), ''); await until('流程結束', async () => (await d.snap()).login.status === 'ended', 15000); await sleep(800); t.ok((await d.page.textContent('[data-test=loginbox]')).includes('仍未登入') && (await state('account')) === 'need', '登入沒完成：留著畫面並顯示仍未登入')
await d.page.click('[data-test=login]'); await until('再次登入', async () => (await d.snap()).login.alive); await sleep(1500); writeFileSync(join(bin, 'go'), ''); await becomes('account'); t.ok((await info('account')).includes('test@example.com') && (await info('account')).includes('切換帳號') && (await at('[data-test=loginbox]')) === 0, '登入完成後自動變 ✔，顯示 email 與方案，終端機收起')
// 根目錄
await d.page.fill('[data-test=root-input]', box.root); await d.page.click('[data-test=root-save]'); await becomes('root'); t.ok((await info('root')).includes(box.root) && (await info('root')).includes('變更'), '工作根目錄設定後變 ✔')
// hooks
await d.page.click('[data-test=home-hooks]'); await becomes('hooks'); const cfg = readJson(box.settings); delete cfg.hooks.Stop; writeFileSync(box.settings, JSON.stringify(cfg)); await becomes('hooks', 'need')
t.ok((await info('hooks')).includes('被改動') && (await d.page.textContent('[data-test=home-hooks]')) === '修復', 'hooks 未安裝 → 安裝 → 被改動顯示「修復」'); await d.page.click('[data-test=home-hooks]'); await becomes('hooks')
// Email
await d.page.click('[data-test=mail-skip]'); await until('收合', async () => (await at('[data-test=ready]')) === 1); t.ok(true, '「我不需要 Email」視為完成；四項完成後收合成「一切就緒」'); await d.page.click('[data-test=ready-open]'); await d.page.click('[data-test=mail-want]'); await becomes('mail', 'need')
await d.page.click('[data-test=mail-settings]'); await d.page.waitForSelector('#mail'); t.ok((await home()) === 0, '「前往設定」開到設定頁的 Email 區')
await d.act({ type: 'saveSettings', patch: { smtp: mail.smtp, minTurnSec: 0 } }); await d.page.click('[data-test=home-tab]'); t.ok((await info('mail')).includes('已設定，未測試'), 'Email 已設定未測試'); await d.page.click('[data-test=home-mail-test]'); await until('收合', async () => (await at('[data-test=ready]')) === 1)
await d.page.click('[data-test=ready-open]'); t.ok(mail.mails.length === 1 && /測試成功（上次成功：.*\d\d:\d\d/.test(await info('mail')), '測試成功並顯示上次成功時間')

// 開始工作
await d.page.click('[data-test=begin-new]'); await d.page.fill('[data-test=task]', '影片'); await d.page.selectOption('[data-test=command]', ''); await d.page.click('[data-test=create]')
await until('新任務', async () => (await d.snap()).tabs.length === 1); s = await d.snap(); const a = s.tabs[0].slots[0].id; await until('PS', async () => (await d.text(a)).includes('影片>')); t.ok((await home()) === 0 && s.tabs[0].slots.length === 4, '「新任務」建資料夾、開在新分頁並切過去')
await d.page.click('[data-test=home-tab]'); mkdirSync(join(box.root, '設計')); await d.page.click('[data-test=begin-existing]'); await d.page.click('.folders button:has-text("設計")'); await d.page.selectOption('[data-test=command]', ''); await d.page.click('[data-test=create]')
await until('既有', async () => (await d.snap()).tabs.length === 2); s = await d.snap(); const b = s.tabs[1].slots[0].id; await until('PS', async () => (await d.text(b)).includes('設計>')); t.ok(true, '「開啟既有資料夾」開在新分頁')
// 總覽
await d.page.keyboard.press('Control+Shift+H'); await sleep(200); t.ok((await home()) === 1, 'Ctrl+Shift+H 回首頁')
await d.page.keyboard.press('Control+2'); await sleep(300); t.ok((await d.snap()).activeTab === s.tabs[1].id && (await home()) === 0, 'Ctrl+數字不把首頁算進去；離開後首頁停止更新（已卸載）'); await d.page.click('[data-test=home-tab]')
const same = () => d.page.evaluate(async () => { const r = (await window.deck.snapshot()).runtime; const c = [...document.querySelectorAll('[data-card]')]; return c.length === 2 && c.every((x) => x.dataset.status === r[x.dataset.card].status) })
await hookVia(d, a, { hook_event_name: 'UserPromptSubmit', session_id: 'a' }); await until('工作中', async () => (await d.page.getAttribute(`[data-card="${a}"]`, 'data-status')) === 'working'); t.ok((await same()) && /工作中.*本輪 \d+ 秒/.test(await d.page.textContent(`[data-card="${a}"]`)), '卡片即時變成工作中並顯示本輪時間')
await hookVia(d, b, { hook_event_name: 'Notification', session_id: 'b', notification_type: 'permission_prompt', message: 'x' }); await until('授權', async () => (await d.page.locator('[data-card]').first().getAttribute('data-card')) === b); t.ok(await same(), '等待授權的卡片排到最前面')
await hookVia(d, a, { hook_event_name: 'Stop', session_id: 'a', last_assistant_message: '## 影片剪好了\n第二行' }); await until('最近', async () => (await at('[data-recent]')) === 1); t.ok((await same()) && (await d.page.textContent('[data-recent]')).includes('影片剪好了') && !(await d.page.textContent('[data-recent]')).includes('第二行'), '做完一輪後「最近的專案」即時出現，附最後訊息第一行')
t.ok((await d.page.textContent('[data-test=home-notices]')).includes('影片剪好了'), '最近通知'); await sleep(1500); await d.page.screenshot({ path: 'test-results/screenshot_home.png' })
const p = await d.page.evaluate(() => { const r = document.querySelector('.pet').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && window.__pet.looping !== undefined }); t.ok(p, '阿財在首頁照常顯示且在範圍內')
await d.page.click('[data-test=notices-all]'); await d.page.waitForSelector('.drawer[data-panel=messages]'); t.ok(true, '「全部」開啟訊息面板'); await d.page.click('[data-test=panel-close]')
await d.page.click(`[data-card="${b}"]`); await sleep(500); t.ok((await d.snap()).activeTab === s.tabs[1].id && (await d.page.evaluate(() => document.activeElement.closest('.slot')?.dataset.slot)) === b && (await home()) === 0, '點卡片跳到正確的分頁與格子')

// 關到 0 個分頁
const x = (id) => d.page.click(`[data-tab="${id}"] button[title="關閉分頁"]`); await x(s.tabs[0].id); await d.page.click('[data-test=ask-yes]'); await until('剩 1', async () => (await d.snap()).tabs.length === 1); await x(s.tabs[1].id); await d.page.waitForSelector('[data-test=ask-yes]'); t.ok((await d.page.textContent('.modal li')).includes('設計'), '最後一個分頁也有 ×；有執行中的 agent 先列出並確認')
await d.page.click('[data-test=ask-yes]'); await until('首頁', async () => (await home()) === 1); t.ok((await d.snap()).tabs.length === 0 && (await at('.tab')) === 0, '關掉最後一個分頁 → 回首頁，不補空白分頁')
for (const k of ['Control+Tab', 'Control+1', 'Alt+1', 'Control+Shift+M']) await d.page.keyboard.press(k); t.ok((await home()) === 1, '0 個分頁時快捷鍵不出錯'); await d.quit()
d = await launch(box, env); await sleep(1500); t.ok((await d.snap()).tabs.length === 0 && (await home()) === 1, '重開後仍是 0 個分頁並顯示首頁')
// 續接
await d.page.click('[data-recent] button:has-text("續接")'); await until('續接', async () => (await d.snap()).tabs.length === 1); const c = (await d.snap()).tabs[0].slots[0]; const want = join(box.root, '影片'); await until('指令', async () => (await d.text(c.id)).includes('ARGS[--continue]'), 20000)
t.ok(c.agent.cwd === want && c.agent.note === '影片' && (await d.text(c.id)).replace(/\n/g, '').includes(`CWD[${want}]`) && (await home()) === 0, '「續接」以 claude --continue 開在正確的資料夾')
await d.page.click('.plus'); await until('2 頁', async () => (await d.snap()).tabs.length === 2); const last = (await d.snap()).activeTab; await d.quit()
d = await launch(box, env); await until('登入狀態', async () => (await d.snap()).auth.checked); await sleep(500); t.ok((await home()) === 0 && (await d.page.locator(`[data-grid="${last}"]:visible`).count()) === 1, '全部就緒且有分頁：回到上次離開時的分頁'); await d.quit()
writeFileSync(join(bin, 'status.json'), OUT); d = await launch(box, env); await until('未登入', async () => (await home()) === 1, 15000); t.ok((await state('account')) === 'need' && (await d.snap()).tabs.length === 2, '登入失效時啟動顯示首頁，分頁保留'); await d.quit(); mail.close(); t.finish()
