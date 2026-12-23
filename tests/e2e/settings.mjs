// 打包版：設定擴充、通知中心、用量（驗收 20–22）
import { fakeSmtp, hookVia, join, launch, mkdirSync, readFileSync, sandbox, sleep, suite, until } from './lib.mjs'
const t = suite('設定'), box = sandbox(), mail = await fakeSmtp(), env = { PAWDECK_MAIL_GAP: '100' }; let d = await launch(box, env); await d.setup()
await d.act({ type: 'addTab' }); let s = await d.snap(); const [t1, t2] = s.tabs, a = t1.slots[0].id, b = t2.slots[1].id
for (const [id, n] of [[a, '影片'], [b, '設計']]) { mkdirSync(join(box.root, n)); await d.act({ type: 'createAgent', slot: id, agent: d.agent(join(box.root, n), n) }) }
await until('終端機', async () => (await d.text(a)).includes('PS ') && (await d.text(b)).includes('PS '))
await d.act({ type: 'saveSettings', patch: { smtp: mail.smtp, minTurnSec: 0 } }); await d.act({ type: 'setSmtpPassword', password: 'SMTP-秘密-123' })
// 用量
const bar = () => d.page.textContent('[data-test=usage]'); t.ok((await bar()) === '尚無用量資料', '沒有資料時顯示「尚無用量資料」')
const now = Math.floor(Date.now() / 1000), sl = (p, reset) => d.type(b, `$b=[Text.Encoding]::UTF8.GetBytes('${JSON.stringify(p === null ? { model: { display_name: 'x' } } : { rate_limits: { five_hour: { used_percentage: p, resets_at: reset }, seven_day: { used_percentage: 41, resets_at: now + 300000 } } })}'); $b | & { param([Parameter(ValueFromPipeline)]$x) } ; [Text.Encoding]::UTF8.GetString($b) | & '${join(box.data, 'hooks', 'pawdeck-status.exe')}' | Out-Null\r`)
await sl(null); await sleep(1500); t.ok((await bar()) === '尚無用量資料', 'JSON 沒有 rate_limits 時維持「尚無用量資料」')
const reset = Math.floor(Date.now() / 1000) + 45 * (Number(process.env.PAWDECK_SLOW) || 1); for (const p of [50, 82, 82, 96, 100]) { await sl(p, reset); await until(`${p}%`, async () => (await bar()).includes(`5 小時 ${p}%`), 15000) }
await d.page.screenshot({ path: 'test-results/screenshot_usage.png', clip: { x: 0, y: 0, width: 1484, height: 90 } }); t.ok(/5 小時 100%（\d\d:\d\d 重置）｜本週 41%（週.重置）.*更新/.test(await bar()), '用量列格式', await bar())
await until('恢復', async () => (await d.page.evaluate(() => window.deck.notices())).some((n) => /5 小時額度已恢復/.test(n.text)), 60000)
let usage = (await d.page.evaluate(() => window.deck.notices())).filter((n) => n.type === 'usage').map((n) => n.text).reverse(); t.ok(usage.length === 4 && /82%/.test(usage[0]) && /96%/.test(usage[1]) && /用盡/.test(usage[2]) && /恢復/.test(usage[3]), '50→82→96→100→重置：各門檻只通知一次，重置後通知恢復', usage.map((x) => x.split('，')[0]).join('；'))
await until('用量信', () => mail.mails.filter((m) => /Claude 帳號/.test(m.subject)).length === 4, 15000); t.ok(mail.mails.some((m) => m.subject === '【用量警告】Claude 帳號｜5 小時用量 82%'), '用量警告信件主旨')
// 通知中心
await d.page.evaluate(() => window.deck.markNotices('all')); await until('歸零', async () => (await d.snap()).unread === 0)
for (let i = 0; i < 5; i++) { await hookVia(d, b, { hook_event_name: 'Stop', session_id: 'n', last_assistant_message: `done ${i}` }); await until('通知', async () => (await d.snap()).unread === i + 1, 15000) }
t.ok((await d.page.textContent('.pet .petbadge')) === '5', '連續 5 則 → 徽章顯示 5'); await d.act({ type: 'selectTab', tab: t1.id })
await d.quit(); d = await launch(box, env); t.ok((await d.snap()).unread === 5, '重開程式後未讀數保留')
const pet = async () => { await until('阿財停下', () => d.page.evaluate(() => window.__pet && !window.__pet.brain.moving), 20000); const r = await d.page.evaluate(() => { const x = document.querySelector('.petbody, .pet').getBoundingClientRect(); return [(x.left + x.right) / 2, (x.top + x.bottom) / 2] }); await d.page.mouse.click(...r) }
await sleep(1500); await pet(); await d.page.waitForSelector('.drawer[data-panel]'); t.ok((await d.page.getAttribute('.drawer', 'data-panel')) === 'messages', '有未讀時點阿財：預設在「訊息」分頁')
await d.page.screenshot({ path: 'test-results/screenshot_messages.png' }); await until('看到即已讀', async () => (await d.snap()).unread === 0, 5000); t.ok((await d.page.locator('.pet .petbadge').evaluate((e) => e.style.display)) === 'none', '看過後徽章歸零')
await d.page.locator('.msg.live').first().click(); await sleep(500); t.ok((await d.snap()).activeTab === t2.id && (await d.page.locator(`[data-slot="${b}"].flash`).count()) === 1, '點訊息跳到正確的分頁與格子')
await d.page.click('[data-test=panel-close]'); await sleep(800); await pet(); await until('問阿財', async () => (await d.page.getAttribute('.drawer', 'data-panel')) === 'ask', 15000); t.ok(true, '沒有未讀時點阿財：開「問阿財」'); await d.act({ type: 'stopHelper' }); await d.page.click('[data-test=panel-close]')
// 字級、主題、快速指令、快捷鍵
await d.act({ type: 'startSlot', slot: a }); await until('重啟', async () => (await d.text(a)).includes('PS ')); await d.act({ type: 'selectTab', tab: t1.id })
await d.act({ type: 'saveSettings', patch: { look: { theme: 'light', font: 'Consolas', fontSize: 20, border: 3, contrast: true } } }); await sleep(600)
const o = await d.page.evaluate((i) => { const x = window.__terminals.get(i); return [x.options.fontSize, x.options.theme.background, document.documentElement.dataset.theme, x.cols] }, a); t.ok(o[0] === 20 && o[1] === '#ffffff' && o[2] === 'light', '字級與主題立即套用到已開啟的格子', JSON.stringify(o)); await d.page.screenshot({ path: 'test-results/screenshot_light.png' })
await d.act({ type: 'saveSettings', patch: { quick: [{ id: 'q', name: '打招呼', text: "'快速'+'指令OK'", enter: true }] } }); await d.page.click(`[data-slot="${a}"] [data-test=quick]`); await d.page.click('.quickmenu button:has-text("打招呼")'); await until('快速指令', async () => /\n快速指令OK/.test(await d.text(a)), 10000); t.ok(true, '快速指令把文字送進指定格並執行')
await d.page.keyboard.press('Alt+3'); await d.page.click('.settings-tab'); await d.page.click('[data-test=key-zoom]'); await d.page.keyboard.press('Control+t'); await d.page.waitForSelector('[data-test=key-error]'); t.ok((await d.page.textContent('[data-test=key-error]')).includes('新分頁'), '快捷鍵衝突有提示'); await d.page.keyboard.press('Control+Shift+K'); await until('改鍵', async () => (await d.snap()).settings.shortcuts.zoom === 'Ctrl+Shift+K'); t.ok(true, '可自訂快捷鍵')
await d.page.selectOption('[data-test=permission]', 'bypassPermissions'); await d.page.click('.modal .danger'); await until('權限', async () => (await d.snap()).settings.permission === 'bypassPermissions'); t.ok((await d.page.locator('.risk').count()) > 0, '略過所有權限需再次確認並顯示紅字'); await d.act({ type: 'saveSettings', patch: { permission: '' } }); await d.page.screenshot({ path: 'test-results/screenshot_settings.png' })
// 勿擾
const q = new Date(), hm = (m) => { const x = new Date(q.getTime() + m * 60000); return `${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}` }; const n0 = mail.mails.length
await d.act({ type: 'saveSettings', patch: { quiet: { enabled: true, from: hm(-5), to: hm(60) } } }); for (const x of ['one', 'two']) { await hookVia(d, a, { hook_event_name: 'Stop', session_id: 'q', last_assistant_message: `quiet ${x}` }); await sleep(1500) }
t.ok(mail.mails.length === n0, '勿擾時段內不寄信'); await d.act({ type: 'saveSettings', patch: { quiet: { enabled: false, from: '23:00', to: '07:00' } } }); const dg = await until('摘要信', () => mail.mails[n0], 10000); await sleep(1500); t.ok(mail.mails.length === n0 + 1 && /^【勿擾時段摘要】2 則：分頁 1／影片/.test(dg.subject) && dg.text.includes('quiet one') && dg.text.includes('quiet two'), '結束後合併成一封摘要信', dg.subject)
// 備份
const file = join(box.dir, '備份.json'), full = await d.snap(); await d.page.evaluate((f) => window.deck.exportBackup(f), file); const text = readFileSync(file, 'utf8'); t.ok(!text.includes('SMTP-秘密') && !/password/i.test(text), '備份檔不含 SMTP 密碼')
await d.quit(); const box2 = sandbox(); d = await launch(box2, env); await d.setup(); const r = await d.page.evaluate((f) => window.deck.importBackup(f), file); const back = await d.snap()
const strip = (x) => JSON.stringify({ ...x.settings, hooksWanted: 0, mailOkAt: 0 }) + JSON.stringify(x.tabs); t.ok(!r.error && strip(back) === strip(full) && !back.hasSmtpPassword && full.settings.mailOkAt > 0 && back.settings.mailOkAt === 0, '全新環境匯入後完整還原（密碼需重新輸入，Email 回到未測試）'); await d.quit(); mail.close(); t.finish()
