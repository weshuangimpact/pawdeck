import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright'

mkdirSync('test-results', { recursive: true })
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// 等待上限依 PAWDECK_SLOW 放大（電腦忙碌時用），只影響等多久，不影響判斷條件
const SLOW = Number(process.env.PAWDECK_SLOW) || 1
export async function until(what, f, ms = 30000) {
  const end = Date.now() + ms * SLOW
  let last
  while (Date.now() < end) {
    try { last = await f(); if (last) return last } catch (e) { last = e.message }
    await sleep(150)
  }
  throw new Error(`逾時：${what}（最後結果：${String(last).slice(0, 300)}）`)
}
export function suite(name) {
  const results = []
  return {
    ok(cond, text, detail = '') { results.push({ pass: !!cond, text }); console.log(`${cond ? '✔' : '✘'} [${name}] ${text}${detail ? `　${detail}` : ''}`) },
    finish() { const bad = results.filter((r) => !r.pass); console.log(`— [${name}] ${results.length - bad.length}/${results.length} 通過`); process.exitCode = bad.length ? 1 : 0 }
  }
}
export function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'pawdeck-e2e-'))
  const root = join(dir, '工作根目錄')
  mkdirSync(root)
  return { dir, root, data: join(dir, 'data'), settings: join(dir, 'claude-settings.json') }
}
export async function launch(box, env = {}) {
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|PAWDECK_)/.test(k)))
  const app = await _electron.launch({
    executablePath: resolve(box.exe ?? process.env.PAWDECK_EXE ?? 'release/win-unpacked/PawDeck.exe'), cwd: box.dir, timeout: 60000,
    env: { ...base, PAWDECK_TEST: '1', PAWDECK_USER_DATA: box.data, PAWDECK_CLAUDE_SETTINGS: box.settings, ...env }
  })
  const page = await app.firstWindow()
  page.on('pageerror', (e) => console.log('畫面錯誤：', e.message))
  await page.waitForSelector('.tabs')
  const snap = () => page.evaluate(() => window.deck.snapshot())
  const act = (a) => page.evaluate((x) => window.deck.action(x), a)
  const text = (id) => page.evaluate((i) => {
    const t = window.__terminals.get(i); if (!t) return ''
    const b = t.buffer.active, out = []
    for (let n = 0; n < b.length; n++) { const l = b.getLine(n); const s = l.translateToString(true); if (l.isWrapped) out[out.length - 1] += s; else out.push(s) }
    return out.join('\n')
  }, id)
  const type = (id, s) => page.evaluate(([i, d]) => window.deck.input(i, d), [id, s])
  const setup = async () => {
    await page.fill('[data-test=root-input]', box.root)
    await page.click('[data-test=root-save]')
    await page.click('[data-test=home-hooks]')
    await until('hooks 安裝', async () => { const s = await snap(); return s.hooks.installed && s.settings.workRoot === box.root })
    if (!(await snap()).tabs.length) await page.click('.plus')
    await until('分頁', async () => (await snap()).tabs.length > 0 && page.locator('.grid:visible').count())
  }
  const agent = (cwd, note, command = '') => ({ note, color: 0, cwd, command, email: true })
  const status = async (id) => (await snap()).runtime[id]?.status
  /** 走畫面切到某個分頁（重開後若有未完成的設定會先停在首頁） */
  const show = async (tab) => { await page.click(`[data-tab="${tab}"]`); await page.waitForSelector(`[data-grid="${tab}"]`, { state: 'visible' }) }
  return { show, app, page, snap, act, text, type, setup, agent, status, quit: () => app.close() }
}
/** 信任提示預設停在「No, exit」；只對測試自己建立的暫存資料夾選 Yes。等到可以輸入 */
export async function trust(d, id) {
  const tail = (await d.text(id)).trimEnd().split('\n').slice(-8).join('\n')
  if (!/enter to confirm/i.test(tail)) return false
  if (/❯\s*(\d\.\s*)?No/i.test(tail)) await d.type(id, '\x1b[B')
  else if (/❯\s*(\d\.\s*)?Yes/i.test(tail)) await d.type(id, '\r')
  await sleep(500)
  return true
}
export async function claudeReady(d, id, ms = 60000) {
  await until('claude 啟動', async () => {
    if (await trust(d, id)) return false
    const tail = (await d.text(id)).trimEnd().split('\n').slice(-8)
    return tail.some((l) => /❯/.test(l)) && !/^PS .*>/.test(tail.at(-1))
  }, ms)
  await sleep(1500)
}
export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
export { join, mkdirSync, readdirSync, readFileSync, writeFileSync }
/** 本機假 SMTP，收到的信解析後放進 mails */
export async function fakeSmtp() {
  const { SMTPServer } = await import('smtp-server'), { simpleParser } = await import('mailparser')
  const mails = []
  const s = new SMTPServer({ authOptional: true, disabledCommands: ['STARTTLS', 'AUTH'], onData: (st, _x, cb) => { void simpleParser(st).then((m) => { mails.push(m); cb() }, cb) } })
  s.on('error', () => {})
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  const port = s.server.address().port
  return { mails, port, smtp: { host: '127.0.0.1', port, secure: false, user: '', from: 'pawdeck@example.com', to: 'you@example.com' }, close: () => s.close() }
}
/** 在格子的 PowerShell 裡用該格的環境變數送 hook */
export const hookVia = (d, id, body) => d.type(id, `$b=[Text.Encoding]::UTF8.GetBytes('${JSON.stringify(body).replace(/'/g, "''")}'); Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$env:PAWDECK_PORT/hook" -Method Post -Body $b -Headers @{'X-PawDeck-Slot'=$env:PAWDECK_SLOT;'X-PawDeck-Token'=$env:PAWDECK_TOKEN} | Out-Null\r`)
