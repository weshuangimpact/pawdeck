import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { HookServer } from '../../src/main/hookServer'
import { HOOK_EVENTS, HooksInstaller, relayCommand } from '../../src/main/hooksInstaller'
import type { HookPayload } from '../../src/main/stateMachine'

let dir: string, settings: string, relay: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ad 掛勾'-")); settings = join(dir, 'settings.json'); relay = join(dir, 'relay.ps1')
  copyFileSync('resources/relay.ps1', relay)
})
const clean = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PAWDECK_')))
const ps = (body: string, env: Record<string, string>) => new Promise<{ code: number | null; ms: number; out: string }>((resolve) => {
  const t = Date.now()
  const c = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', relayCommand(relay)], { env: { ...clean(), ...env } as NodeJS.ProcessEnv })
  let out = ''
  c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d))
  c.on('close', (code) => resolve({ code, ms: Date.now() - t, out }))
  c.stdin.on('error', () => {}); c.stdin.end(Buffer.from(body, 'utf8'))
})

describe('settings.json 安裝與移除', () => {
  it.each([
    ['一般', '{\n  "theme": "dark"\n}\n'], ['tab 縮排＋CRLF＋BOM', '\uFEFF{\r\n\t"a": 1,\r\n\t"hooks": {"Stop": [{"hooks": [{"type":"command","command":"echo 我的"}]}]}\r\n}\r\n'], ['單行', '{"hooks":{},"x":[1, 2]}']
  ])('%s：移除後逐位元相同', (_n, text) => {
    writeFileSync(settings, text); const i = new HooksInstaller(settings, relay, join(dir, 'pawdeck-status.exe'), true)
    i.install(); i.install(); expect(i.status().installed).toBe(true)
    const v = JSON.parse(readFileSync(settings, 'utf8').replace(/^\uFEFF/, ''))
    for (const e of HOOK_EVENTS) expect(v.hooks[e].filter((g: { hooks: { command: string }[] }) => g.hooks[0].command.includes('relay.ps1'))).toHaveLength(1)
    if (text.includes('我的')) expect(v.hooks.Stop[0].hooks[0].command).toBe('echo 我的')
    const backup = readdirSync(dir).filter((f) => f.includes('pawdeck-bak')).sort()[0]
    expect(readFileSync(join(dir, backup))).toEqual(Buffer.from(text))
    i.remove(); expect(readFileSync(settings)).toEqual(Buffer.from(text)); expect(i.status().installed).toBe(false)
  })
  it('安裝後使用者另外改的設定會保留；壞掉的檔案不動', () => {
    writeFileSync(settings, '{\n  "a": 1\n}'); const i = new HooksInstaller(settings, relay, join(dir, 'pawdeck-status.exe'), true); i.install()
    const v = JSON.parse(readFileSync(settings, 'utf8')); v.b = 2; writeFileSync(settings, JSON.stringify(v)); i.remove()
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({ a: 1, b: 2 })
    writeFileSync(settings, '{oops'); expect(() => i.install()).toThrow(); expect(readFileSync(settings, 'utf8')).toBe('{oops')
  })
  it('原本沒有設定檔：移除後也沒有', () => { const i = new HooksInstaller(settings, relay, join(dir, 'pawdeck-status.exe'), true); i.install(); i.remove(); expect(existsSync(settings)).toBe(false) })
})

describe('relay.ps1（Windows PowerShell 5.1）', () => {
  it('繁中與大型內容不變，並帶上格子與時間', async () => {
    const got: { slot: string; p: HookPayload; at: number }[] = []
    const s = new HookServer('tok', (slot, p, at) => got.push({ slot, p, at }), () => {}); const port = await s.start()
    const msg = '繁體中文「注音ㄅㄆㄇ」𠮷 emoji 🎬\n第二行 ' + '長'.repeat(100000)
    const r = await ps(JSON.stringify({ hook_event_name: 'Stop', last_assistant_message: msg }), { PAWDECK_SLOT: 's1', PAWDECK_PORT: String(port), PAWDECK_TOKEN: 'tok' })
    expect(r).toMatchObject({ code: 0, out: '' }); expect(got).toHaveLength(1); expect(got[0].p.last_assistant_message).toBe(msg); expect(got[0].slot).toBe('s1'); expect(Date.now() - got[0].at).toBeLessThan(20000)
    await ps('{"hook_event_name":"Stop"}', { PAWDECK_SLOT: 's1', PAWDECK_PORT: String(port), PAWDECK_TOKEN: 'bad' }); expect(got).toHaveLength(1)
    s.stop()
  })
  it('沒有 PAWDECK_SLOT：立即結束、不連線', async () => {
    let hits = 0; const srv = createServer(() => { hits++ }); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = String((srv.address() as { port: number }).port)
    expect(await ps('{}', { PAWDECK_PORT: port, PAWDECK_TOKEN: 't' })).toMatchObject({ code: 0, out: '' })
    const direct = await new Promise<number | null>((res) => { const c = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', relay], { env: { ...clean(), PAWDECK_PORT: port } as NodeJS.ProcessEnv, stdio: ['pipe', 'ignore', 'ignore'] }); c.on('close', res) }) // stdin 故意不關
    expect(direct).toBe(0); expect(hits).toBe(0); srv.close()
  })
  it('PawDeck 沒開或沒回應時 2 秒內放棄並回傳 0', async () => {
    const srv = createServer(() => {}); await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const r = await ps('{"a":1}', { PAWDECK_SLOT: 's', PAWDECK_PORT: String((srv.address() as { port: number }).port), PAWDECK_TOKEN: 't' })
    expect(r).toMatchObject({ code: 0, out: '' }); expect(r.ms).toBeLessThan(8000)
    expect(await ps('{"a":1}', { PAWDECK_SLOT: 's', PAWDECK_PORT: '1', PAWDECK_TOKEN: 't' })).toMatchObject({ code: 0, out: '' }); srv.close()
  })
})
