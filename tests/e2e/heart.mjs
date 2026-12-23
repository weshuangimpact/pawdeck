// 打包版：心跳、看門狗、休眠、睡眠阻擋（驗收 23）
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { fakeSmtp, hookVia, join, launch, mkdirSync, readFileSync, readJson, sandbox, sleep, suite, trust, until, writeFileSync } from './lib.mjs'
const t = suite('心跳'), box = sandbox(), mail = await fakeSmtp(), env = { PAWDECK_LOST_MS: '6000', PAWDECK_WIRE_MS: '8000', PAWDECK_MAIL_GAP: '300' }
let d = await launch(box, env); await d.setup()
const ids = (await d.snap()).tabs[0].slots.map((x) => x.id), names = ['編譯', '關閉偵測', '被結束', '沒接上']
await d.act({ type: 'saveSettings', patch: { smtp: mail.smtp, silentMin: .1 } }); await d.act({ type: 'setSmtpPassword', password: 'PW-only-memory' })
for (const [i, n] of names.entries()) { mkdirSync(join(box.root, n)); if (i < 3) await d.act({ type: 'createAgent', slot: ids[i], agent: d.agent(join(box.root, n), n) }) }
await d.act({ type: 'updateAgent', slot: ids[1], patch: { silentMin: 0 } })
await until('終端機', async () => (await Promise.all(ids.slice(0, 3).map((i) => d.text(i)))).every((x) => x.includes('PS ')))
const notices = () => d.page.evaluate(() => window.deck.notices()), has = (type, re) => until(`通知 ${re}`, async () => (await notices()).find((n) => n.type === type && re.test(n.text)), 40000)
const got = (re, ms = 40000) => until(`信件 ${re}`, () => mail.mails.find((m) => re.test(m.subject)), ms)
t.ok(!(await d.snap()).awake, '沒有格子工作中：睡眠阻擋器未啟用')

// (a)(g)
await hookVia(d, ids[0], { hook_event_name: 'UserPromptSubmit', session_id: 'a' }); await hookVia(d, ids[1], { hook_event_name: 'UserPromptSubmit', session_id: 'b' })
await until('工作中', async () => (await d.status(ids[0])) === 'working' && (await d.status(ids[1])) === 'working'); t.ok((await d.snap()).awake, '有格子工作中：睡眠阻擋器啟用')
await d.type(ids[0], "Start-Sleep 14; '有動'+'靜了'\r")
await until('久無動靜', async () => (await d.status(ids[0])) === 'silent', 20000); const label = await d.page.textContent(`[data-slot="${ids[0]}"] .status`)
await has('silent', /沒有任何動靜/); t.ok(/久無動靜 \d+ 秒/.test(label), '長時間無輸出 → 久無動靜，標題列顯示沉默時間，並通知', label); t.ok((await d.snap()).awake, '久無動靜時仍不讓電腦睡眠')
const m1 = await got(/^【久無動靜】/); t.ok(m1.subject === '【久無動靜】分頁 1／編譯（編譯）', '【久無動靜】信件主旨', m1.subject)
await until('恢復', async () => (await d.status(ids[0])) === 'working', 20000); await has('silent', /^恢復動靜/); t.ok(true, '有輸出後回到工作中並補「恢復動靜」'); t.ok((await d.status(ids[1])) === 'working', '個別關閉偵測的格子不受影響')

// (f)
await hookVia(d, ids[0], { hook_event_name: 'Stop', session_id: 'a' }); await until('完成', async () => (await d.status(ids[0])) === 'waiting')
await d.act({ type: 'updateAgent', slot: ids[1], patch: { silentMin: .15 } }); await hookVia(d, ids[1], { hook_event_name: 'PostToolUse', session_id: 'b' }); await sleep(1500)
await d.app.evaluate(({ powerMonitor }) => powerMonitor.emit('suspend')); await sleep(11000); await d.app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'))
const sl = await has('lost', /^電腦休眠了/); await sleep(1500); t.ok(/期間 1 格 agent 中斷：分頁 1／關閉偵測/.test(sl.text) && (await d.status(ids[1])) === 'working', '休眠／喚醒：通知正確，不誤判為久無動靜', sl.text)
await d.act({ type: 'updateAgent', slot: ids[1], patch: { silentMin: 0 } })

// (e)
await d.type(ids[2], '"PID=$PID"\r'); const pid = Number(await until('PID', async () => /\nPID=(\d+)/.exec(await d.text(ids[2]))?.[1])); process.kill(pid)
await has('crash', /程序異常結束/); t.ok((await d.status(ids[2])) === 'ended' && !!(await got(/^【異常結束】分頁 1／被結束（被結束）$/)), '直接結束 PTY 程序 → 異常結束通知與信件')

// (c) 真的 relay.ps1，兩次故意送到錯的連接埠
const relay = join(box.data, 'hooks', 'relay.ps1'), fire = `'{"hook_event_name":"PostToolUse","session_id":"b"}' | powershell -NoProfile -ExecutionPolicy Bypass -File '${relay}'`
await d.type(ids[1], `${fire}; $p=$env:PAWDECK_PORT; $env:PAWDECK_PORT='1'; ${fire}; ${fire}; $env:PAWDECK_PORT=$p; ${fire}\r`)
await until('遺失數', async () => (await d.snap()).runtime[ids[1]].lost === 2, 60000); t.ok((await d.page.textContent(`[data-slot="${ids[1]}"] [data-test=lost]`)).includes('遺失 2'), '丟掉兩個事件 → 標題列顯示遺失 2'); await has('error', /遺失 2 個事件/)

// (b) 真的 claude，但設定檔沒有 PawDeck 的 hooks
await d.act({ type: 'createAgent', slot: ids[3], agent: d.agent(join(box.root, '沒接上'), '沒接上', 'claude --model haiku --setting-sources project') })
await until('hooks 沒接上', async () => { await trust(d, ids[3]); return (await d.snap()).runtime[ids[3]].hookless }, 60000)
const hn = await has('error', /hooks 沒接上/); t.ok(hn.action === 'hooks' && (await d.page.locator(`[data-slot="${ids[3]}"] [data-test=hookless]`).count()) === 1, 'claude 啟動卻沒收到 hook → 「hooks 沒接上」與檢查按鈕')
await d.page.click(`[data-slot="${ids[3]}"] [data-test=hookless]`); await d.page.waitForSelector('#hooks'); t.ok(true, '檢查按鈕開啟 Hooks 設定')
const cfg = readJson(box.settings); delete cfg.hooks.Stop; writeFileSync(box.settings, JSON.stringify(cfg)); await has('error', /缺少 hook：Stop/); await d.page.click('[data-test=install-hooks]')
await until('修復', async () => (await d.snap()).hooks.installed); t.ok(true, 'settings.json 被改 → 通知並可一鍵修復')

// (d) 強制結束
const dogs = () => { const o = execFileSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='PawDeck.exe'\" | ? { $_.CommandLine -like '*watchdog.js*' } | % { \"$($_.ProcessId)|$($_.CommandLine)\" }"], { encoding: 'utf8' }); return o.split(/\r?\n/).filter((l) => l.includes(box.data)) }
let dog = dogs(); t.ok(dog.length === 1 && !dog[0].includes('PW-only'), '看門狗獨立執行，命令列沒有密碼')
const walk = (p) => readdirSync(p).flatMap((f) => { const q = join(p, f); try { return statSync(q).isDirectory() ? walk(q) : [q] } catch { return [] } })
t.ok(!walk(box.data).some((f) => { try { return readFileSync(f).includes('PW-only-memory') } catch { return false } }), '資料夾內沒有任何檔案含明文密碼')
const lost = () => mail.mails.filter((m) => m.subject === '【失聯】PawDeck 異常中止')
process.kill(await d.app.evaluate(() => process.pid)); await until('【失聯】信', () => lost().length === 1, 40000); const body = lost()[0].text; t.ok(['分頁 1／關閉偵測', '工作中', '沒接上'].every((x) => body.includes(x)), '強制結束主程式 → 看門狗寄出【失聯】信，列出各格狀態')
await until('看門狗結束', () => dogs().length === 0, 20000)
d = await launch(box, env); const rec = (await d.snap()).recovery; await sleep(3000)
t.ok(rec?.slots.length >= 2 && (await d.page.locator('[data-test=recovery] button').count()) === rec.slots.length + 1 && lost().length === 1, '重開後顯示「上次異常中止」與逐格續接，不重複寄信', `${rec?.slots.length} 格`); await has('lost', /上次異常中止，當時有 \d+ 格/)
await d.page.screenshot({ path: 'test-results/screenshot_recovery.png' })
// 看門狗也不在時（例如斷電）由下次啟動補發
await sleep(2500); const w2 = dogs(); for (const l of w2) process.kill(Number(l.split('|')[0])); process.kill(await d.app.evaluate(() => process.pid)); await sleep(9000); t.ok(w2.length === 1 && lost().length === 1, '看門狗也被結束時不會寄出')
writeFileSync(relay, '# 被改掉'); d = await launch(box, env); await until('補發', () => lost().length === 2, 20000); t.ok(true, '下次啟動時補發【失聯】信'); await has('error', /relay\.ps1 內容被改動/); t.ok((await d.snap()).hooks.partial, '啟動時發現腳本被改動並通知')
await d.act({ type: 'installHooks' }); t.ok((await d.snap()).hooks.installed && readFileSync(`${relay}.bak`, 'utf8') === '# 被改掉', '修復前保留被改動的檔案')
await d.quit(); await sleep(10000); t.ok(lost().length === 2 && dogs().length === 0 && readJson(join(box.data, 'heartbeat.json')).end === 'quit', '正常結束：不寄信，看門狗一起結束')
mail.close(); t.finish()
