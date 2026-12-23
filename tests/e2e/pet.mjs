// 打包版：阿財與效能
import { existsSync } from 'node:fs'
import { join, launch, mkdirSync, readFileSync, sandbox, sleep, suite, until, writeFileSync } from './lib.mjs'
const t = suite('阿財'), box = sandbox()
const d = await launch(box); await d.setup()
let s = await d.snap(); const ids = s.tabs[0].slots.map((x) => x.id)
const names = ['影片', '設計', '遊戲', '報告']
for (const [i, n] of names.entries()) { mkdirSync(join(box.root, n)); await d.act({ type: 'createAgent', slot: ids[i], agent: d.agent(join(box.root, n), n) }) }
await until('終端機', async () => (await d.text(ids[3])).includes('PS ')); await sleep(800)
const pet = () => d.page.evaluate(() => { const v = window.__pet, b = v.brain, r = document.querySelector('.pet').getBoundingClientRect(); return { x: b.x, y: b.y, action: b.action, goal: b.goalKey, moving: b.moving, bubble: document.querySelector('.petbubble').textContent, frames: v.frames, looping: v.looping, box: [r.left, r.top, r.right, r.bottom], w: innerWidth, h: innerHeight } })
let p = await pet(); t.ok(p.box[0] >= 0 && p.box[1] >= 0 && p.box[2] <= p.w && p.box[3] <= p.h, '在視窗範圍內')
// 事件：用真正的 hook 通道送入
const hook = (i, body) => d.type(ids[i], `$b=[Text.Encoding]::UTF8.GetBytes('${JSON.stringify(body)}'); Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$env:PAWDECK_PORT/hook" -Method Post -Body $b -Headers @{'X-PawDeck-Slot'=$env:PAWDECK_SLOT;'X-PawDeck-Token'=$env:PAWDECK_TOKEN} | Out-Null\r`)
await d.page.evaluate((i) => window.__terminals.get(i).focus(), ids[0])
await hook(1, { hook_event_name: 'UserPromptSubmit', session_id: 'a' }); await until('工作中', async () => (await d.status(ids[1])) === 'working')
await hook(1, { hook_event_name: 'Stop', session_id: 'a', last_assistant_message: 'ok' })
p = await until('做完提醒', async () => { const x = await pet(); return x.bubble === '設計 做完了' && !x.moving && x }, 20000)
const near = (sel) => d.page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] }, sel)
let r = await near(`.slot[data-slot="${ids[1]}"]`); t.ok(p.x > r[0] && p.x < r[2] && Math.abs(p.y - r[1]) < 90 && p.action === 'wag', '完成：到那一格旁搖尾巴，泡泡「設計 做完了」')
await hook(2, { hook_event_name: 'Notification', session_id: 'b', notification_type: 'permission_prompt', message: 'x' })
p = await until('等授權提醒', async () => { const x = await pet(); return x.bubble === '遊戲 在等你' && !x.moving && x }, 30000)
r = await near(`.slot[data-slot="${ids[2]}"]`); t.ok(p.x > r[0] && p.x < r[2] && p.box[1] > r[1] - (p.box[3] - p.box[1]) && p.box[3] < r[1] + 28 + (p.box[3] - p.box[1]) + 10, '等待授權：守在那一格旁，泡泡「遊戲 在等你」')
await d.page.screenshot({ path: 'test-results/screenshot_grid.png' })
t.ok((await d.page.evaluate(() => document.activeElement.closest('.slot')?.dataset.slot)) === ids[0], '阿財走動不搶終端機焦點')
await d.page.click('.plus'); s = await d.snap()
p = await until('跨分頁提醒', async () => { const x = await pet(), b = await near(`[data-tab="${s.tabs[0].id}"]`); return x.bubble === '遊戲 在等你' && !x.moving && Math.abs(x.x - (b[0] + b[2]) / 2) < 70 && x.y < 160 && x }, 20000)
t.ok((await d.page.locator(`[data-tab="${s.tabs[0].id}"].perm`).count()) === 1, '別的分頁等授權：阿財到該分頁標籤下方，標籤變橘色')
await d.page.click(`[data-pending="${ids[2]}"]`); await sleep(500)
t.ok((await d.snap()).activeTab === s.tabs[0].id && (await d.page.evaluate(() => document.activeElement.closest('.slot')?.dataset.slot)) === ids[2], '點待處理項目跳到正確分頁並聚焦該格')
await hook(2, { hook_event_name: 'PostToolUse', session_id: 'b' }); await until('解除', async () => !(await pet()).goal, 15000); t.ok(true, '授權處理完後離開')
// 覆蓋層
const hit = await d.page.evaluate(() => { const b = document.querySelector('.pet').getBoundingClientRect(); const out = []; for (const e of document.querySelectorAll('.term')) { const r = e.getBoundingClientRect(); for (let i = 1; i < 6; i++) for (let j = 1; j < 6; j++) { const x = r.left + r.width * i / 6, y = r.top + r.height * j / 6; if (x > b.left && x < b.right && y > b.top && y < b.bottom) continue; out.push(!!document.elementFromPoint(x, y).closest('.term')) } } return out })
t.ok(hit.length > 80 && hit.every(Boolean), '覆蓋層不攔截終端機點擊', `${hit.length} 個取樣點`)
// 拖曳與點擊
const rest = () => until('停下', async () => { const x = await pet(); return !x.moving && x.action !== 'land' && x }, 20000)
const centre = async () => { const x = await rest(); return [(x.box[0] + x.box[2]) / 2, (x.box[1] + x.box[3]) / 2] }
let [x, y] = await centre(); await d.page.mouse.move(x, y); await d.page.mouse.down(); await d.page.mouse.move(700, 300, { steps: 8 }); await sleep(150); const held = await pet(); await d.page.mouse.move(-500, 5000, { steps: 3 }); const out = await pet(); await d.page.mouse.move(1000, 60, { steps: 3 }); await d.page.mouse.up(); await sleep(400)
t.ok(held.action === 'hang' && out.box[0] >= -1 && out.box[3] <= out.h + 1 && (await d.page.locator('.drawer').count()) === 0, '可拎起、拖不出視窗、拖曳不會誤開面板')
await d.page.evaluate((i) => window.__terminals.get(i).focus(), ids[0]); [x, y] = await centre(); await d.page.mouse.click(x, y, { button: 'right' }); await d.page.waitForSelector('.menu'); t.ok((await d.page.textContent('.menu')).includes('丟球'), '右鍵選單'); await d.page.click('.menu button:first-child'); await sleep(300); t.ok((await pet()).action === 'happy', '摸頭')
// 視窗隱藏
await d.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].hide()); await sleep(400); const f1 = await pet(); await sleep(1500); const f2 = await pet()
t.ok(!f2.looping && f1.frames === f2.frames, '視窗隱藏時動畫迴圈完全停止'); await d.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive()); await sleep(800); t.ok((await pet()).frames > f2.frames, '顯示後恢復')
// 各動作截圖
mkdirSync('test-results/acai_poses', { recursive: true })
await d.page.evaluate(() => { const o = document.createElement('div'); o.id = 'stage'; o.style.cssText = 'position:fixed;inset:0;background:#dfe7ee;z-index:9'; document.body.append(o); document.querySelector('.pet').style.zoom = 1 })
const actions = Object.keys(JSON.parse(readFileSync('resources/pet/pet.json', 'utf8')).actions)
for (const a of actions) {
  await d.page.evaluate((n) => { const v = window.__pet; v.brain.setGoal(null); v.brain.bubble = n === 'bark' ? '汪！' : ''; v.brain.x = 400; v.brain.y = 400; v.brain.dir = 1; document.querySelector('.pet').style.opacity = 1; v.freeze(n); v.freeze(n); const p = document.querySelector('.pet'); p.style.transform += ' scale(3)'; p.style.transformOrigin = '50% 100%'; p.style.opacity = 1 }, a)
  await sleep(280); await d.page.screenshot({ path: `test-results/acai_poses/${a}.png`, clip: { x: 230, y: 110, width: 340, height: 310 } })
}
t.ok(actions.length >= 18, `輸出 ${actions.length} 個動作截圖`)
await d.quit()

// 效能：8 格同時輸出，比較有無阿財
const b2 = sandbox(), q = await launch(b2); await q.setup(); await q.act({ type: 'resizeTab', tab: (await q.snap()).tabs[0].id, count: 8 })
const many = (await q.snap()).tabs[0].slots.map((v) => v.id)
for (const [i, id] of many.entries()) { mkdirSync(join(b2.root, `p${i}`)); await q.act({ type: 'createAgent', slot: id, agent: q.agent(join(b2.root, `p${i}`), `p${i}`) }) }
await until('8 格', async () => (await Promise.all(many.map((i) => q.text(i)))).every((v) => v.includes('PS '))); await sleep(2500)
const cpu = async (ms) => { const get = () => q.app.evaluate(({ app }) => app.getAppMetrics().map((m) => [m.type, m.cpu.percentCPUUsage])); await get(); await sleep(ms); return (await get()).reduce((n, [, v]) => n + v, 0) }
const fps = (ms) => q.page.evaluate((n) => new Promise((res) => { let c = 0, worst = 0, last = performance.now(); const e = last + n; const f = (now) => { c++; worst = Math.max(worst, now - last); last = now; now < e ? requestAnimationFrame(f) : res([Math.round(c / n * 1000), Math.round(worst)]) }; requestAnimationFrame(f) }), ms)
const show = (v) => q.act({ type: 'saveSettings', patch: { pet: { show: v } } })
await show(false); await sleep(500); const idleOff = await cpu(6000); await show(true); await q.page.evaluate(() => { const b = window.__pet.brain; b.nest(); b.teleport(b.corner()) }); await sleep(1500); const idleOn = await cpu(6000)
for (const id of many) await q.type(id, "1..60000 | % { \"$_ 輸出測試 \" + ('x'*60) }\r")
await sleep(1500); const [f8on, w8on] = await fps(4000), busyOn = await cpu(4000); await show(false); await sleep(300); const [f8off, w8off] = await fps(4000), busyOff = await cpu(4000)
const perf = { ...JSON.parse(existsSync('test-results/perf.json') ? readFileSync('test-results/perf.json', 'utf8') : '{}'), 閒置CPU_無阿財: idleOff, 閒置CPU_阿財睡覺: idleOn, 八格輸出_有阿財: { fps: f8on, 最長幀ms: w8on, cpu: busyOn }, 八格輸出_無阿財: { fps: f8off, 最長幀ms: w8off, cpu: busyOff } }
writeFileSync('test-results/perf.json', JSON.stringify(perf, null, 2)); console.log(JSON.stringify(perf))
t.ok(idleOn - idleOff < 3, '阿財休息時 CPU 增加趨近 0', `${idleOff.toFixed(2)}% → ${idleOn.toFixed(2)}%`); t.ok(f8on >= 30 && f8on >= f8off * .8, '8 格同時輸出時不卡頓', `${f8on} fps（無阿財 ${f8off}）`)
await q.quit(); t.finish()
