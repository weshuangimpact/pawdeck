import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { withTab } from './util'
import { Deck } from '../../src/main/deck'
import { PowerWatch, SeqTracker, Silence } from '../../src/main/heartbeat'
import { HookServer } from '../../src/main/hookServer'
import { HooksInstaller } from '../../src/main/hooksInstaller'
import type { Notice } from '../../src/shared/types'

const dir = () => mkdtempSync(join(tmpdir(), 'ad-hb-'))
const setup = async (command = 'claude', recent = '') => {
  const notes: Omit<Notice, 'id' | 'at' | 'read'>[] = [], warns: string[] = [], valid: (() => boolean)[] = [], cwd = dir()
  const d = new Deck(withTab(), { save: () => {}, changed: () => {}, slotEnv: () => ({}), effect: () => {}, encrypt: (s) => s, testMail: async () => {}, log: () => {}, notify: (n) => notes.push(n), warn: (_s, t, _a, _b, v) => { warns.push(t); if (v) valid.push(v) }, extra: () => ({}) as never, helperCommand: () => '',
    pty: { start: () => {}, kill: () => {}, write: () => {}, recent: () => recent }, hooks: { status: () => ({ installed: true, partial: false, issues: [], path: '' }) } as never, readAuth: async () => ({ checked: true, loggedIn: true }) })
  const id = d.config.tabs[0].slots[0].id
  await d.dispatch({ type: 'createAgent', slot: id, agent: { note: '編譯', color: 0, cwd, command, email: true } }); await new Promise((r) => setTimeout(r))
  return { d, id, notes, warns, valid, m: d.machines.get(id)! }
}
const MIN = 60_000, ev = (hook_event_name: string, x = {}) => ({ hook_event_name, session_id: 's', ...x })

describe('久無動靜', () => {
  it('超過門檻變久無動靜，有動靜就恢復；只在工作中計算', async () => {
    const { d, id, m, notes, warns, valid } = await setup(); const t = Date.now()
    d.tick(t + 60 * MIN); expect(m.status).toBe('idle'); d.hook(id, ev('UserPromptSubmit'), t); m.lastActivity = t
    d.tick(t + 10 * MIN - 1); expect(m.status).toBe('working'); d.tick(t + 10 * MIN); expect(m.status).toBe('silent'); d.tick(t + 11 * MIN); expect(notes.filter((n) => n.type === 'silent')).toHaveLength(1); expect(notes.at(-1)).toMatchObject({ important: true, source: '分頁 1／編譯' }); expect(warns).toEqual(['silent']); expect(valid[0]()).toBe(true)
    expect(d.busySlots()).toHaveLength(1); d.touch(id, t + 12 * MIN); expect(m.status).toBe('working'); expect(notes.at(-1)).toMatchObject({ important: false, text: '恢復動靜（沉默了 12 分 0 秒）' }); expect(valid[0]()).toBe(false); expect(m.turnStart).toBe(t)
  })
  it('每格可另設或關閉；久無動靜時收到 Stop 正常結束這一輪', async () => {
    const { d, id, m } = await setup(); const t = Date.now(); d.hook(id, ev('UserPromptSubmit'), t); m.lastActivity = t
    await d.dispatch({ type: 'updateAgent', slot: id, patch: { silentMin: 0 } }); d.tick(t + 999 * MIN); expect(m.status).toBe('working')
    await d.dispatch({ type: 'updateAgent', slot: id, patch: { silentMin: 30 } }); d.tick(t + 29 * MIN); expect(m.status).toBe('working'); d.tick(t + 30 * MIN); expect(m.status).toBe('silent'); await d.dispatch({ type: 'updateAgent', slot: id, patch: { silentMin: undefined } }); expect(d.findSlot(id)!.slot.agent).not.toHaveProperty('silentMin')
    d.hook(id, ev('Stop'), Date.now()); expect(m.status).toBe('waiting')
  })
  it('休眠的時間不算沉默', async () => {
    const { d, id, m, notes } = await setup(); const t = Date.now(); d.hook(id, ev('UserPromptSubmit'), t); m.lastActivity = t - 90 * MIN; d.slept(88 * MIN); d.tick(t); expect(m.status).toBe('working'); expect(notes.at(-1)!.text).toBe('電腦休眠了 88 分鐘，期間 1 格 agent 中斷：分頁 1／編譯')
  })
})

describe('hook 管線', () => {
  it('30 秒內有輸出卻沒有 hook → 沒接上；收到事件就解除；停在信任提示不誤報', async () => {
    const a = await setup(); const t = a.m.wireFrom!; a.d.tick(t + 60_000); expect(a.m.hookless).toBe(false); a.m.lastActivity = t + 5; a.d.tick(t + 29_999); expect(a.m.hookless).toBe(false); a.d.tick(t + 30_000); expect(a.m.hookless).toBe(true); expect(a.notes.at(-1)).toMatchObject({ action: 'hooks', important: true }); a.d.hook(a.id, ev('SessionStart'), t); expect(a.m.hookless).toBe(false)
    const b = await setup('claude', 'Do you trust this folder?'); b.m.lastActivity = Date.now() + 5; b.d.tick(Date.now() + 90_000); expect(b.m.hookless).toBe(false); b.d.userInput(b.id, '\r'); b.m.lastActivity = Date.now() + 5; b.d.tick(Date.now() + 31_000); expect(b.m.hookless).toBe(true)
    const c = await setup(''); expect(c.m.wireFrom).toBeNull()
  })
  it('序號：亂序不算、跳號過寬限期才算、晚到會扣回；重新啟動前的事件忽略', async () => {
    const s = new SeqTracker(1000); s.see(2, 0); s.see(1, 10); s.see(5, 20); expect(s.tick(900)).toBe(false); s.see(4, 950); expect(s.tick(1100)).toBe(true); expect(s.lost).toBe(1); s.see(3, 2000); expect(s.lost).toBe(0)
    const { d, id, m } = await setup(); d.hook(id, ev('UserPromptSubmit'), Date.now(), { seq: 1, run: 'old' }); expect(m.status).toBe('idle'); d.hook(id, ev('UserPromptSubmit'), Date.now(), { seq: 4, run: m.run }); d.tick(Date.now() + 16_000); expect(m.lost).toBe(3)
  })
  it('relay 同時執行時序號不重複、不跳號；送不到的事件會留下缺口', async () => {
    const h = dir(); mkdirSync(join(h, 'seq')); copyFileSync('resources/relay.ps1', join(h, 'relay.ps1')); const got: number[] = [], s = new HookServer('t', (_a, _b, _c, m) => { got.push(m.seq); expect(m.run).toBe('r1') }, () => {}), port = String(await s.start())
    const go = (p: string) => new Promise((r) => { const c = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(h, 'relay.ps1')], { env: { ...process.env, PAWDECK_SLOT: 's', PAWDECK_RUN: 'r1', PAWDECK_PORT: p, PAWDECK_TOKEN: 't' }, stdio: ['pipe', 'ignore', 'ignore'] }); c.on('close', r); c.stdin.end('{"hook_event_name":"Stop"}') })
    await Promise.all(Array.from({ length: 6 }, () => go(port))); expect([...got].sort()).toEqual([1, 2, 3, 4, 5, 6]); await go('1'); await go(port); expect(got.at(-1)).toBe(8); s.stop()
  })
  it('腳本被改動或刪除會回報，修復前備份；升級時自動更新', () => {
    const h = dir(), f = join(h, 'settings.json'), r = join(h, 'hooks', 'relay.ps1'), e = join(h, 'hooks', 'pawdeck-status.exe'), mk = (v: string) => new HooksInstaller(f, r, e, true, { relay: Buffer.from(v), status: Buffer.from('exe') })
    const i = mk('v1'); i.deploy(); i.install(); expect(i.status()).toMatchObject({ installed: true, issues: [] }); const j = mk('v2'); j.deploy(); expect(j.status().installed).toBe(true)
    writeFileSync(r, '被改'); j.deploy(); expect(j.status()).toMatchObject({ installed: false, partial: true, issues: ['relay.ps1 內容被改動'] }); j.install(); expect(j.status().installed).toBe(true); expect(readFileSync(`${r}.bak`, 'utf8')).toBe('被改')
    const v = JSON.parse(readFileSync(f, 'utf8')); delete v.hooks.Stop; delete v.statusLine; writeFileSync(f, JSON.stringify(v)); expect(j.status().issues).toEqual(['settings.json 缺少 hook：Stop', 'settings.json 缺少 status line（用量監控）']); expect(existsSync(e)).toBe(true)
  })
})

describe('異常結束、休眠、看門狗判斷', () => {
  it('PTY 結束：執行中或代碼非 0 → 異常；完成後正常關閉不報；SessionEnd 晚到不報', async () => {
    const run = async (evs: string[], code: number, late?: string) => { const { d, id, notes } = await setup(); for (const e of evs) d.hook(id, ev(e), Date.now()); d.ptyExit(id, code); if (late) d.hook(id, ev(late), Date.now()); await new Promise((r) => setTimeout(r, 2700)); return notes.filter((n) => n.type === 'crash').length }
    expect(await Promise.all([run(['SessionStart', 'UserPromptSubmit'], 0), run(['SessionStart'], 1), run(['SessionStart', 'UserPromptSubmit', 'Stop'], 0), run(['SessionStart'], 0, 'SessionEnd'), run(['SessionStart'], 0), run([], 0)])).toEqual([1, 1, 0, 0, 1, 0])
  }, 10000)
  it('休眠以事件為準，沒有事件時看時間跳躍，不重複通知', () => {
    const w: number[] = [], p = new PowerWatch(0, (ms) => w.push(ms)); p.tick(5000); p.suspend(6000); expect(p.sleeping).toBe(true); p.resume(606_000); p.tick(607_000); expect(w).toEqual([600_000]); p.tick(607_000 + 300_000); expect(w).toEqual([600_000, 300_000]); p.resume(910_000); expect(w).toHaveLength(2)
  })
  it('看門狗：心跳停 60 秒才算；自己也睡著的時間不算', () => {
    const s = new Silence(60_000, 5000, 0); let t = 0; const run = (n: number, mark: string) => { let r = false; for (let i = 0; i < n; i++) r = s.tick(mark, (t += 5000)); return r }
    expect(run(12, 'a')).toBe(false); expect(run(2, 'a')).toBe(true); expect(run(1, 'b')).toBe(false); t += 3600_000; expect(s.tick('b', t)).toBe(false); expect(run(10, 'b')).toBe(false); expect(run(4, 'b')).toBe(true)
  })
})
