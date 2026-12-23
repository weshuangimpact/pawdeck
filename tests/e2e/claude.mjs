// 打包版＋真正的 claude：狀態、授權、三分頁、活動紀錄、寄信（驗收 4、5、10、13、16）
import { claudeReady, fakeSmtp, join, launch, mkdirSync, readdirSync, readFileSync, sandbox, sleep, suite, until, writeFileSync } from './lib.mjs'
const t = suite('claude'), box = sandbox(), mail = await fakeSmtp(); mkdirSync('test-results/hook_samples', { recursive: true })
const d = await launch(box, { PAWDECK_HOOK_SAMPLES: join(process.cwd(), 'test-results/hook_samples'), PAWDECK_MAIL_GAP: '500' }); await d.setup()
await d.act({ type: 'saveSettings', patch: { smtp: mail.smtp, minTurnSec: 0, decisionSec: 3 } }); await d.act({ type: 'addTab' }); await d.act({ type: 'addTab' })
const tabs = (await d.snap()).tabs, ids = tabs.map((x) => x.slots[0].id), names = ['影片', '設計', '遊戲'], cmd = `claude --model haiku --permission-mode manual --settings '${box.settings}'`
for (const [i, n] of names.entries()) { mkdirSync(join(box.root, n)); await d.act({ type: 'createAgent', slot: ids[i], agent: d.agent(join(box.root, n), n, cmd) }) }
await Promise.all(ids.map((i) => claudeReady(d, i, 90000)))
await until('閒置', async () => (await Promise.all(ids.map((i) => d.status(i)))).every((s) => s === 'idle'), 30000); t.ok(true, '三個分頁各啟動一個 claude，狀態皆為閒置')
const seen = {}; let watching = true
const watcher = (async () => { while (watching) { const r = (await d.snap()).runtime; for (const i of ids) { const l = (seen[i] ??= []); if (l.at(-1) !== r[i].status) l.push(r[i].status) } await sleep(60) } })()
const say = async (id, s) => { await d.type(id, `\x1b[200~${s}\x1b[201~`); await sleep(700); await d.type(id, '\r') }
// 兩格同時跑
await Promise.all([say(ids[0], '只回覆這三行，不要用工具：\n# 影片完成\n第一行｜繁中\n| a | b |\n|---|---|\n| 1 | 2 |'), say(ids[1], '只回覆「設計完成」四個字，不要用工具')])
await until('兩格完成', async () => (await d.status(ids[0])) === 'waiting' && (await d.status(ids[1])) === 'waiting', 90000); await sleep(1500)
t.ok(seen[ids[0]].join('>') === 'idle>working>waiting', '閒置 → 工作中 → 等你回覆', seen[ids[0]].join(' → ')); t.ok((await d.text(ids[0])).includes('影片完成') && (await d.text(ids[1])).includes('設計完成'), '背景分頁持續執行，輸出沒有遺失')
const stop = JSON.parse(readFileSync('test-results/hook_samples/Stop.json', 'utf8')), dir = join(box.data, 'activity'), log = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n')
t.ok(log.includes(stop.last_assistant_message) && log.includes('設計完成') && log.includes('影片完成'), '兩格各一輪都寫入活動紀錄，內容與最後訊息逐字相同')
const done = await until('【完成】信', () => mail.mails.filter((m) => m.subject.startsWith('【完成】')).length >= 2 && mail.mails.find((m) => m.subject.includes('影片')), 20000); t.ok(done.subject === '【完成】分頁 1／影片（影片）' && done.text.includes('影片完成') && done.html.includes('<table'), '假 SMTP 收到【完成】信', done.subject); writeFileSync('test-results/sample_mail_done.html', done.html)
// 授權：第三格在背景以外的分頁觸發
await d.act({ type: 'selectTab', tab: tabs[0].id }); await say(ids[2], '用 Bash 工具執行：node -e "setTimeout(()=>console.log(1234*2),5000)"，完成後只回覆輸出')
await until('等待授權', async () => (await d.status(ids[2])) === 'permission', 90000)
t.ok((await d.page.locator(`[data-tab="${tabs[2].id}"].perm`).count()) === 1 && (await d.page.locator(`[data-pending="${ids[2]}"]`).count()) === 1, '背景分頁等待授權：分頁標籤與待處理列都有顯示')
const dec = await until('【待決議】信', () => mail.mails.find((m) => m.subject.startsWith('【待決議】')), 20000); t.ok(dec.subject === '【待決議】分頁 3／遊戲（遊戲）' && dec.text.includes('1234'), '假 SMTP 收到【待決議】信並附待核准的指令', dec.subject); writeFileSync('test-results/sample_mail_decision.html', dec.html)
await d.page.click(`[data-pending="${ids[2]}"]`); await sleep(600); t.ok((await d.snap()).activeTab === tabs[2].id && (await d.page.evaluate(() => document.activeElement.closest('.slot')?.dataset.slot)) === ids[2], '點待處理項目跳到正確分頁與格子')
await d.page.keyboard.press('Enter'); await until('回到工作中', async () => (await d.status(ids[2])) === 'working', 15000); await until('完成', async () => (await d.status(ids[2])) === 'waiting', 90000); t.ok((await d.text(ids[2])).includes('2468'), '核准後回到工作中並完成', seen[ids[2]].join(' → '))
watching = false; await watcher
// Shift+Enter 換行、多行貼上
await d.page.keyboard.type('AAA'); await d.page.keyboard.press('Shift+Enter'); await d.page.keyboard.type('BBB'); await sleep(800); /* 逐列讀原始畫面：claude 會把一列填滿，合併折行會把兩列黏在一起 */ const tail = await d.page.evaluate((i) => { const b = window.__terminals.get(i).buffer.active; return Array.from({ length: b.length }, (_, n) => b.getLine(n).translateToString(true)).slice(-20) }, ids[2]); t.ok(tail.some((l, i) => l.includes('AAA') && tail[i + 1]?.includes('BBB')) && (await d.status(ids[2])) === 'waiting', 'Shift+Enter 在 claude 裡換行，不送出', `${await d.status(ids[2])}｜${tail.filter((l) => /AAA|BBB/.test(l)).join('⏎')}`)
const r = await d.snap(); t.ok(!ids.some((i) => r.runtime[i].hookless || r.runtime[i].lost), '真實使用時 hooks 接上且沒有遺失事件')
console.log('用量資料：', JSON.stringify(r.usage), '樣本：', readdirSync('test-results/hook_samples').join(' '))
await d.page.screenshot({ path: 'test-results/screenshot_tabs.png' })
// SessionEnd
await d.page.keyboard.press('Control+c'); await sleep(400); await d.type(ids[1], '/exit'); await sleep(1000); await d.type(ids[1], '\r'); await until('已結束', async () => (await d.status(ids[1])) === 'ended', 20000); t.ok(true, '離開 claude → 已結束')
await sleep(3000); t.ok(!(await d.page.evaluate(() => window.deck.notices())).some((n) => n.type === 'crash'), '正常離開不會誤報異常結束')
await d.quit(); mail.close(); t.finish()
