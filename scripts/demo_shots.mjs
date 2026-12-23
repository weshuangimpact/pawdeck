// 用示範資料重新產生 docs/ 的截圖與信件範例。先 npm run dist，再執行 node scripts/demo_shots.mjs
// 假的 claude 指令、假的帳號與專案；視窗在螢幕外，不會用到真正的設定與帳號
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fakeSmtp, hookVia, launch, sleep, until } from '../tests/e2e/lib.mjs'
const dir = 'C:\\PawDeckDemo', out = 'docs/screenshots'
if (existsSync(dir)) throw new Error(`${dir} 已存在，請先確認內容並移走`)
const box = { dir, root: join(dir, 'projects'), data: join(dir, 'data'), settings: join(dir, '.claude', 'settings.json') }, bin = join(dir, 'bin')
for (const p of [box.root, join(dir, '.claude'), bin, out]) mkdirSync(p, { recursive: true })
writeFileSync(join(bin, 'status.json'), '{"loggedIn":false}')
writeFileSync(join(bin, 'claude.cmd'), '@echo off\r\nif "%1 %2"=="auth status" type "%~dp0status.json"\r\nexit /b 0\r\n')
const fake = join(dir, 'res.json'); writeFileSync(fake, JSON.stringify({ cpu: 34, mem: 58, diskFree: 210 }))
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH'), env = { [pathKey]: `${bin};${process.env[pathKey]}`, PAWDECK_MAIL_GAP: '100', PAWDECK_FAKE_RESOURCES: fake }
const mail = await fakeSmtp(); let d
try {
  d = await launch(box, env); const shot = (n, o = {}) => d.page.screenshot({ path: `${out}/${n}.png`, ...o })
  await until('未登入', async () => (await d.page.getAttribute('[data-step=account]', 'data-state')) === 'need'); await sleep(2500); await shot('first-run')
  writeFileSync(join(bin, 'status.json'), '{"loggedIn":true,"email":"you@example.com","subscriptionType":"max"}'); await d.act({ type: 'refreshAuth' }); await d.setup()
  await d.act({ type: 'saveSettings', patch: { smtp: { ...mail.smtp, host: '127.0.0.1' }, minTurnSec: 0, decisionSec: 1, quick: [{ id: 'q', name: '回報進度', text: '說明目前進度', enter: true }] } })
  await d.act({ type: 'addTab' }); let s = await d.snap(); await d.act({ type: 'renameTab', tab: s.tabs[0].id, name: '產品開發' }); await d.act({ type: 'renameTab', tab: s.tabs[1].id, name: '文件' })
  const ids = s.tabs[0].slots.map((x) => x.id), doc = s.tabs[1].slots[0].id
  const demo = [
    [ids[0], '示範專案 A', '網站改版', [['Cyan', '> 把首頁改成響應式版面'], ['', ''], ['White', '● 我先檢查現有的版面設定。'], ['DarkGray', '  Read src/pages/index.tsx'], ['DarkGray', '  Edit src/styles/layout.css  (+42 -17)'], ['Green', '  ✓ 12 個測試通過'], ['', ''], ['Yellow', '✻ 正在調整手機版導覽列…']]],
    [ids[1], '示範專案 B', '資料整理', [['Cyan', '> 把三份 CSV 合併成一份報表'], ['', ''], ['White', '● 完成了，合併後共 1,280 筆。'], ['White', '  - 重複資料 14 筆已移除'], ['White', '  - 結果在 report.xlsx'], ['', ''], ['White', '要不要再依月份分成不同工作表？']]],
    [ids[2], '示範專案 C', '自動測試', [['Cyan', '> 執行整套測試並修正失敗的項目'], ['', ''], ['White', '● 需要執行下列指令：'], ['DarkGray', '  npm run test:all'], ['', ''], ['Yellow', '  要允許這個指令嗎？'], ['White', '  ❯ 1. 允許'], ['White', '    2. 不允許']]],
    [ids[3], '示範專案 D', '版本紀錄', [['Cyan', '> 整理這個月的變更紀錄'], ['', ''], ['White', '● 已寫入 CHANGELOG.md']]],
    [doc, '示範文件', '使用手冊', [['Cyan', '> 校對第三章'], ['White', '● 校對完成，改了 6 處錯字。']]]
  ]
  for (const [i, [id, folder, note, lines]] of demo.entries()) {
    const cwd = join(box.root, folder); mkdirSync(cwd); writeFileSync(join(dir, `demo${i}.ps1`), `\uFEFFClear-Host\r\n${lines.map(([c, t]) => `Write-Host '${t}'${c ? ` -ForegroundColor ${c}` : ''}`).join('\r\n')}\r\n`)
    await d.act({ type: 'createAgent', slot: id, agent: { ...d.agent(cwd, note), color: i } })
  }
  await until('終端機', async () => (await Promise.all(demo.map(([id]) => d.text(id)))).every((x) => x.includes('PS ')), 60000)
  const now = Math.floor(Date.now() / 1000), line = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 42, resets_at: now + 9000 }, seven_day: { used_percentage: 28, resets_at: now + 300000 } } })
  await d.type(doc, `'${line}' | & '${join(box.data, 'hooks', 'pawdeck-status.exe')}' | Out-Null\r`)
  const hook = (id, b) => hookVia(d, id, { session_id: id, cwd: box.root, ...b }), go = (id) => hook(id, { hook_event_name: 'UserPromptSubmit', prompt: 'x' })
  for (const [id] of demo) await go(id)
  await until('工作中', async () => (await Promise.all(demo.map(([id]) => d.status(id)))).every((x) => x === 'working'))
  const msg = '## 完成了，合併後共 1,280 筆\n\n| 檔案 | 筆數 |\n|---|---|\n| a.csv | 430 |\n| b.csv | 512 |\n| c.csv | 352 |\n\n- 重複資料 14 筆已移除\n- 結果在 `report.xlsx`\n\n要不要再依月份分成不同工作表？'
  await hook(doc, { hook_event_name: 'Stop', last_assistant_message: '校對完成，改了 6 處錯字。' }); await hook(ids[3], { hook_event_name: 'Stop', last_assistant_message: '已寫入 CHANGELOG.md' }); await hook(ids[1], { hook_event_name: 'Stop', last_assistant_message: msg })
  await hook(ids[2], { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude 需要你的授權：npm run test:all' })
  await until('狀態', async () => (await d.status(ids[2])) === 'permission' && (await d.status(ids[1])) === 'waiting'); await sleep(800)
  for (const [i, [id]] of demo.entries()) await d.type(id, `& '${join(dir, `demo${i}.ps1`)}'\r`)
  const done = await until('完成信', () => mail.mails.find((m) => m.subject.startsWith('【完成】') && m.subject.includes('資料整理'))), dec = await until('待決議信', () => mail.mails.find((m) => m.subject.startsWith('【待決議】') && m.subject.includes('自動測試')))
  writeFileSync('docs/sample_mail_done.html', done.html); writeFileSync('docs/sample_mail_decision.html', dec.html); console.log(done.subject, dec.subject)
  await d.act({ type: 'selectTab', tab: s.tabs[0].id }); if (await d.page.locator('[data-test=home]').count()) await d.page.click(`[data-tab="${s.tabs[0].id}"]`)
  await sleep(6000); await until('阿財就位', () => d.page.evaluate(() => !window.__pet.brain.moving), 30000); await sleep(1500); await shot('main')
  await d.act({ type: 'saveSettings', patch: { look: { theme: 'light', font: 'Cascadia Mono', fontSize: 13, border: 1, contrast: false } } }); await sleep(800); await shot('light'); await d.act({ type: 'saveSettings', patch: { look: { theme: 'dark', font: 'Cascadia Mono', fontSize: 13, border: 1, contrast: false } } })
  await d.act({ type: 'sendTestMail' }); await d.page.click('[data-test=home-tab]'); await sleep(6000); await shot('home')
  await d.page.click('[data-test=notices-all]'); await d.page.waitForSelector('.drawer[data-panel=messages]'); await sleep(600); await shot('messages'); await d.page.click('[data-test=panel-close]')
  await d.act({ type: 'saveSettings', patch: { minTurnSec: 120, decisionSec: 120, smtp: { host: 'smtp.example.com', port: 465, secure: true, user: 'you@example.com', from: '', to: 'you@example.com' } } })
  await d.page.click('.settings-tab'); await sleep(800); await shot('settings')
  await d.page.evaluate(() => [...document.querySelectorAll('h2')].find((h) => h.textContent === '關於').scrollIntoView()); await sleep(500); await shot('about')
} finally { await d?.quit().catch(() => {}); mail.close(); await sleep(1500); rmSync(dir, { recursive: true, force: true }) }
