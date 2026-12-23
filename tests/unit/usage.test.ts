import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HookServer } from '../../src/main/hookServer'
import { HooksInstaller } from '../../src/main/hooksInstaller'
import { inQuiet, MailGate } from '../../src/main/mailGate'
import type { Mail } from '../../src/main/mail'
import { NoticeCenter } from '../../src/main/notices'
import { statusCommand, stripStatus } from '../../src/main/statusLine'
import { usageBody, usageSubject, usageText, UsageTracker } from '../../src/main/usage'
import { comboOf, conflict, defaultShortcuts, matchShortcut } from '../../src/shared/keys'
import { composeCommand } from '../../src/shared/layout'

const H = 3600_000, T0 = Date.UTC(2026, 11, 23, 4)
const rl = (five: number | null, week: number | null = null, reset = T0 + 3 * H) => ({ rate_limits: { ...(five === null ? {} : { five_hour: { used_percentage: five, resets_at: reset / 1000 } }), ...(week === null ? {} : { seven_day: { used_percentage: week, resets_at: (T0 + 90 * H) / 1000 } }) } })

describe('用量', () => {
  it('50 → 82 → 96 → 100 → 重置：各門檻一次，重置後通知恢復，新時間窗重新計算', () => {
    const u = new UsageTracker(undefined, () => [80, 95]); const kinds = (p: number, t: number, r?: number) => u.update(rl(p, null, r), t).events.map((e) => `${e.kind}${Math.round(e.percent)}`)
    expect(kinds(50, T0)).toEqual([]); expect(kinds(82, T0 + 1)).toEqual(['warn82']); expect(kinds(84, T0 + 2)).toEqual([]); expect(kinds(96, T0 + 3)).toEqual(['warn96']); expect(kinds(97, T0 + 4)).toEqual([]); expect(kinds(100, T0 + 5)).toEqual(['exhausted100']); expect(kinds(100, T0 + 6)).toEqual([])
    expect(u.tick(T0 + 3 * H - 1)).toEqual([]); const r = u.tick(T0 + 3 * H + 1); expect(r.map((e) => e.kind)).toEqual(['restored']); expect(u.snapshot().five_hour).toBeNull(); expect(u.tick(T0 + 3 * H + 2)).toEqual([])
    expect(kinds(85, T0 + 4 * H, T0 + 8 * H)).toEqual(['warn85'])
  })
  it('沒有 rate_limits、單一時間窗缺少、閒置 session 的舊資料、過期資料', () => {
    const u = new UsageTracker(undefined, () => [80, 95]); expect(u.update({ model: {} }, T0).changed).toBe(false); expect(u.snapshot()).toEqual({ five_hour: null, seven_day: null })
    u.update(rl(null, 40), T0); expect(u.snapshot().five_hour).toBeNull(); expect(u.snapshot().seven_day!.percent).toBe(40)
    u.update(rl(60), T0 + 1); u.update(rl(30), T0 + 2); expect(u.snapshot().five_hour).toMatchObject({ percent: 60, at: T0 + 1 }); u.update(rl(99, null, T0 - 1), T0 + 3); expect(u.snapshot().five_hour!.percent).toBe(60)
    for (const bad of [null, 1, { rate_limits: { five_hour: { used_percentage: '9', resets_at: 1 } } }]) expect(u.update(bad, T0 + 4).changed).toBe(false)
  })
  it('跨兩個門檻只通知一次、限流、重開後不重複、文字', () => {
    const u = new UsageTracker(undefined, () => [80, 95]); expect(u.limited(T0)).toEqual([]); const ev = u.update(rl(96, 41), T0).events; expect(ev).toHaveLength(1)
    expect(u.limited(T0 + 1)).toMatchObject([{ kind: 'exhausted', limited: true }]); const again = new UsageTracker(JSON.parse(JSON.stringify(u.dump())), () => [80, 95]); expect(again.update(rl(97), T0 + 2).events).toEqual([])
    expect(usageSubject({ kind: 'warn', key: 'five_hour', percent: 85, resetsAt: T0 })).toBe('【用量警告】Claude 帳號｜5 小時用量 85%'); expect(usageText(ev[0])).toContain('重置'); const b = usageBody(u.snapshot(), ['設計／影片']); for (const x of ['96%', '41%', '設計／影片']) expect(b).toContain(x)
  })
})

describe('status line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ad sl-')), exe = join(dir, 'pawdeck-status.exe'); copyFileSync('resources/pawdeck-status.exe', exe)
  const bash = ['C:\\Program Files\\Git\\bin\\bash.exe', join(process.env.LOCALAPPDATA ?? '', 'Programs/Git/bin/bash.exe')].find(existsSync) ?? 'bash'
  const env = (e: object) => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PAWDECK_'))), ...e }) as NodeJS.ProcessEnv
  const sh = (cmd: string, body: string, e = {}, file = bash, args = ['-c', cmd]) => new Promise<{ out: Buffer; code: number | null; ms: number }>((res) => { const t = performance.now(), c = spawn(file, args, { env: env(e) }), o: Buffer[] = []; c.stdout.on('data', (d) => o.push(d)); c.on('close', (code) => res({ out: Buffer.concat(o), code, ms: performance.now() - t })); c.stdin.on('error', () => {}); c.stdin.end(body) })
  const json = JSON.stringify({ model: { id: 'x', display_name: 'Opus 中文' }, context_window: { current_usage: { a: 1 }, used_percentage: 12.6 }, rate_limits: { five_hour: { used_percentage: 62, resets_at: 9999999999 } } })
  const orig = `node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write("\\x1b[32m我的列\\x1b[0m "+j.model.display_name+"\\n第二行 $HOME\\n")})' # 註解`
  it('包裝既有指令：輸出逐位元相同、JSON 送達、結束碼保留', async () => {
    const got: unknown[] = [], s = new HookServer('t', () => {}, () => {}, (j) => got.push(j)), port = String(await s.start()), e = { PAWDECK_SLOT: 's', PAWDECK_PORT: port, PAWDECK_TOKEN: 't' }
    const plain = await sh(orig, json), wrapped = await sh(statusCommand(exe, orig, true), json, e); expect(plain.out.length).toBeGreaterThan(10); expect(wrapped.out).toEqual(plain.out); await new Promise((r) => setTimeout(r, 100)); expect(got).toEqual([JSON.parse(json)])
    expect((await sh(statusCommand(exe, 'cat >/dev/null; exit 3', true), json, e)).code).toBe(3)
    const ps = await sh('', json, e, 'powershell.exe', ['-NoProfile', '-Command', statusCommand(exe, "Write-Output 'PS列'", false)]); expect(ps.out.toString()).toMatch(/PS/); s.stop()
  })
  it('沒有既有指令：印出模型與 context；沒有 SLOT 不連線；PawDeck 沒開也照印', async () => {
    let hits = 0; const srv = createServer(() => { hits++ }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); const port = String((srv.address() as { port: number }).port), c = statusCommand(exe, null, true)
    const r = await sh(c, json, { PAWDECK_PORT: port, PAWDECK_TOKEN: 't' }); expect(r.out.toString()).toBe('Opus 中文｜context 13%\n'); await new Promise((x) => setTimeout(x, 100)); expect(hits).toBe(0); srv.close()
    expect((await sh(c, json, { PAWDECK_SLOT: 's', PAWDECK_PORT: '1', PAWDECK_TOKEN: 't' })).out.toString()).toContain('context 13%'); expect((await sh(c, '壞掉')).out.toString().trim()).toBe('Claude'); expect((await sh(c, '{"model":{"display_name":"A"},"context_window":{"used_percentage":null},"rate_limits":{"five_hour":{"used_percentage":9}}}')).out.toString()).toBe('A\n')
  })
  it('安裝與移除：既有 status line 完整還原', () => {
    for (const text of [`{\n    "statusLine": {"type": "command", "command": ${JSON.stringify(orig)}, "padding": 2}\n}`, '{"theme":"dark"}']) {
      const f = join(dir, 'settings.json'); writeFileSync(f, text); const i = new HooksInstaller(f, 'C:\\relay.ps1', exe, true); i.install(); const v = JSON.parse(readFileSync(f, 'utf8')); expect(v.statusLine.command).toContain('pawdeck-status.exe'); if (text.includes('padding')) expect(v.statusLine.padding).toBe(2)
      i.install(); expect(i.status().installed).toBe(true); const w = JSON.parse(readFileSync(f, 'utf8')); w.extra = 1; i.remove(); expect(readFileSync(f, 'utf8')).toBe(text); writeFileSync(f, JSON.stringify(w)); i.remove(); expect(JSON.parse(readFileSync(f, 'utf8'))).toEqual({ ...JSON.parse(text), extra: 1 })
    }
    for (const b of [true, false]) for (const o of [null, orig]) expect(stripStatus(statusCommand(exe, o, b))).toBe(o); expect(stripStatus('echo x')).toBeUndefined()
  })
})

describe('勿擾、通知中心、快捷鍵', () => {
  const q = { enabled: true, from: '23:00', to: '07:00' }, at = (h: number, m = 0) => new Date(2026, 11, 23, h, m)
  it('勿擾時段合併成一封，重開不遺失', async () => {
    expect([22, 23, 3, 7].map((h) => inQuiet(q, at(h)))).toEqual([false, true, true, false]); expect(inQuiet({ enabled: true, from: '09:00', to: '12:00' }, at(10))).toBe(true); expect(inQuiet({ ...q, enabled: false }, at(3))).toBe(false)
    const f = join(mkdtempSync(join(tmpdir(), 'ad-g-')), 'h.json'), sent: Mail[] = []; let now = at(23, 30); const make = () => new MailGate(f, () => q, async (m) => { sent.push(m) }, () => {}, () => now), m = (n: string): Mail => ({ subject: `【完成】${n}`, text: `全文${n}`, html: `<html><body x><p>全文${n}</p></body></html>` })
    const g = make(); await g.deliver(m('設計'), '分頁／設計'); await g.deliver(m('影片'), '分頁／影片'); await g.flush(); expect(sent).toHaveLength(0)
    now = at(7, 1); const g2 = make(); await g2.flush(); await g2.flush(); expect(sent).toHaveLength(1); expect(sent[0].subject).toBe('【勿擾時段摘要】2 則：分頁／設計、分頁／影片'); for (const x of ['全文設計', '全文影片']) { expect(sent[0].text).toContain(x); expect(sent[0].html).toContain(x) }; expect(existsSync(f)).toBe(false); await g2.deliver(m('x'), 'x'); expect(sent).toHaveLength(2)
  })
  it('通知保留 500 則、未讀數重開仍在、相同錯誤不重複', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ad-n-')), 'n.json'), c = new NoticeCenter(f, () => {}); for (let i = 0; i < 505; i++) c.add({ type: 'done', source: 's', text: String(i), important: false }); expect(c.list()).toHaveLength(500); expect(c.list()[0].text).toBe('504'); c.mark('all'); c.add({ type: 'error', source: '', text: 'e', important: true }); expect(c.add({ type: 'error', source: '', text: 'e', important: true })).toBeNull()
    const d = new NoticeCenter(f, () => {}); expect(d.unread()).toBe(1); d.clear('done'); expect(d.list()).toHaveLength(1)
  })
  it('快捷鍵比對與衝突；模型與權限旗標', () => {
    const m = defaultShortcuts(), k = (code: string, o = {}) => ({ code, key: '', ctrlKey: false, altKey: false, shiftKey: false, ...o }); expect(matchShortcut(m, k('Digit3', { ctrlKey: true }))).toEqual({ id: 'tabN', n: 3 }); expect(matchShortcut(m, k('Tab', { ctrlKey: true, shiftKey: true }))!.id).toBe('prevTab'); expect(matchShortcut(m, k('KeyC', { ctrlKey: true }))).toBeNull(); expect(comboOf(k('ControlLeft', { ctrlKey: true }))).toBe('')
    expect(conflict(m, 'zoom', 'Ctrl+T')).toContain('新分頁'); expect(conflict(m, 'zoom', 'Ctrl+5')).toContain('分頁'); expect(conflict(m, 'zoom', 'Ctrl+C')).toBeTruthy(); expect(conflict(m, 'zoom', 'A')).toBeTruthy(); expect(conflict(m, 'zoom', 'Ctrl+Shift+K')).toBe('')
    expect(composeCommand('claude --continue', 'opus', 'plan')).toBe('claude --model opus --permission-mode plan --continue'); expect(composeCommand('claude', '', '')).toBe('claude'); expect(composeCommand('', 'opus', 'plan')).toBe(''); expect(composeCommand('claude', 'a; rm', '')).toBe('claude')
  })
})
