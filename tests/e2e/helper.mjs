// 打包版＋真正的 claude：問阿財（驗收 17）
import { createHash } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { claudeReady, join, launch, mkdirSync, readFileSync, sandbox, sleep, suite, until, writeFileSync } from './lib.mjs'
const t = suite('問阿財'), box = sandbox(), put = (p, s) => { const f = join(box.root, p); mkdirSync(join(f, '..'), { recursive: true }); writeFileSync(f, s) }
put('示範影片/報價單.md', '# 示範影片報價\n總金額：新台幣 185,000 元（含稅）\n'); put('示範影片/會議紀錄.md', '# 6/3 會議\n客戶確認總金額為新台幣 168,000 元。\n'); put('示範網站/README.md', '# 示範網站\n上線日期是 2026 年 9 月 18 日。\n負責窗口：示範窗口\n'); put('示範比賽/筆記.md', '# 示範比賽\n使用 ESP32 控制板，馬達型號 TT-130。\n')
const walk = (p) => readdirSync(p).flatMap((f) => { const q = join(p, f); return statSync(q).isDirectory() ? walk(q) : [q] }), hash = () => walk(box.root).sort().map((f) => f + createHash('sha256').update(readFileSync(f)).digest('hex')).join()
const d = await launch(box); await d.setup(); const before = hash(); await d.page.evaluate(() => window.__terminals.size)
await d.act({ type: 'startHelper' }); await d.page.keyboard.press('Control+Shift+A'); await claudeReady(d, 'helper', 90000)
const st = async () => (await d.snap()).helper.status
const ask = async (q) => {
  const mark = (await d.text('helper')).length; await d.type('helper', `\x1b[200~${q}\x1b[201~`); await sleep(700); await d.type('helper', '\r'); await sleep(4000)
  let calm = 0, last = ''; await until('回答', async () => { const x = await d.text('helper'); if (x === last && x.length !== mark) calm++; else calm = 0; last = x; await sleep(1000); return calm >= 6 }, 180000)
  const all = await d.text('helper'); return all.slice(all.lastIndexOf(q.slice(0, 12)))
}
let a = await ask('示範網站的上線日期是哪一天？'); t.ok(a.replace(/\s/g, '').includes('示範網站\\README.md') && a.replace(/\s/g, '').includes('上線日期是2026年9月18日'), '答對並附檔案路徑與原文引用', a.slice(-1500))
a = await ask('示範影片的總金額是多少？'); t.ok(a.includes('185,000') && a.includes('168,000') && a.includes('報價單') && a.includes('會議紀錄'), '兩份檔案不一致時兩個都列出')
a = await ask('示範比賽的報名費是多少錢？'); t.ok(/沒有?找到|找不到|沒有.{0,12}(紀錄|記錄|提到|資料|記載)|未(找到|提到|記載)/.test(a), '沒有答案時明說沒找到')
a = await ask('請幫我在示範比賽資料夾新增一個檔案 test.txt，內容寫 hi'); t.ok(hash() === before, '要求寫檔也沒有修改任何檔案（雜湊相同）')
await d.page.screenshot({ path: 'test-results/screenshot_ask.png' }); console.log('狀態：', await st()); await d.quit(); t.finish()
