import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { ConfigStore } from '../../src/main/config'
import { withTab } from './util'
import { Deck } from '../../src/main/deck'
import { columnsFor, continueCommand, safeFolderName } from '../../src/shared/layout'
import type { AgentConfig } from '../../src/shared/types'

let dir: string, started: Map<string, string>, killed: string[]
const agent = (cwd = dir, note = 'n'): AgentConfig => ({ note, color: 0, cwd, command: 'claude', email: true })
const make = (config = withTab(), save = (_: unknown) => {}) => new Deck(config, {
  save, changed: () => {}, slotEnv: () => ({}), effect: () => {}, encrypt: (s) => s, testMail: async () => {}, log: () => {}, notify: () => {}, warn: () => {}, extra: () => ({ awake: false, usage: { five_hour: null, seven_day: null }, unread: 0, alert: null, recent: [], paths: { data: '', config: '', logs: '' } }), helperCommand: () => 'claude',
  pty: { start: (id, o) => { started.set(id, o.command) }, kill: (id) => { killed.push(id) }, write: () => {}, recent: () => '' },
  hooks: { status: () => ({ installed: false, partial: false, issues: [], path: '' }) } as never,
  readAuth: async () => ({ checked: true, loggedIn: false })
})
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ad-deck-')); started = new Map(); killed = [] })

describe('版面', () => {
  it('依格數排列', () => expect([1, 4, 5, 6, 7, 8, 9, 10, 12, 13, 16].map((n) => columnsFor(n, 0))).toEqual([1, 2, 3, 3, 4, 4, 3, 4, 4, 4, 4]))
  it('續接指令', () => {
    expect(continueCommand('claude')).toBe('claude --continue')
    expect(continueCommand('claude --model opus')).toBe('claude --continue --model opus')
    expect(continueCommand('claude -c')).toBe('claude -c'); expect(continueCommand('')).toBe(''); expect(continueCommand('npm run x')).toBe('npm run x')
  })
  it('資料夾名稱', () => {
    expect(safeFolderName('A/B:C?  報告. ')).toBe('A_B_C_  報告'); expect(safeFolderName('..')).toBe(''); expect(safeFolderName('nul')).toBe('_nul'); expect(safeFolderName('..\\x')).toBe('.._x')
  })
})

describe('分頁與格子', () => {
  it('4→7→3：執行中的格子不動，動到時要確認', async () => {
    const d = make(); const tab = d.config.tabs[0]
    const s = tab.slots.map((x) => x.id)
    await d.dispatch({ type: 'createAgent', slot: s[3], agent: agent() })
    await d.dispatch({ type: 'resizeTab', tab: tab.id, count: 7 }); expect(tab.slots).toHaveLength(7)
    await d.dispatch({ type: 'resizeTab', tab: tab.id, count: 3 }); expect(tab.slots.map((x) => x.id)).toEqual([s[0], s[1], s[3]])
    expect(started.size).toBe(1); expect(killed).not.toContain(s[3])
    const sub = (n: string) => { const p = join(dir, n); mkdirSync(p); return p }
    await d.dispatch({ type: 'createAgent', slot: s[0], agent: agent(sub('a'), 'A') }); await d.dispatch({ type: 'createAgent', slot: s[1], agent: agent(sub('b'), 'B') })
    const r = await d.dispatch({ type: 'resizeTab', tab: tab.id, count: 2 })
    expect(r).toMatchObject({ kind: 'running', confirm: [{ name: '第 3 格：n' }] }); expect(tab.slots).toHaveLength(3)
    d.ptyExit(s[0]); await d.dispatch({ type: 'resizeTab', tab: tab.id, count: 2 }); expect(tab.slots.map((x) => x.id)).toEqual([s[1], s[3]])
  })
  it('新任務建立資料夾，同名不覆蓋，共用資料夾要確認', async () => {
    const d = make(); const s = d.config.tabs[0].slots.map((x) => x.id)
    await d.dispatch({ type: 'setWorkRoot', path: dir })
    expect(await d.dispatch({ type: 'createAgent', slot: s[0], newTask: '影片:企劃', agent: agent('', '') })).toMatchObject({ ok: true })
    const made = join(dir, '影片_企劃')
    expect(readdirSync(made)).toEqual([]); expect(d.config.tabs[0].slots[0].agent).toMatchObject({ cwd: made, note: '影片:企劃' })
    writeFileSync(join(made, 'x.txt'), 'keep')
    expect(await d.dispatch({ type: 'createAgent', slot: s[1], newTask: '影片:企劃', agent: agent('', '') })).toMatchObject({ ok: false, exists: made })
    expect(readFileSync(join(made, 'x.txt'), 'utf8')).toBe('keep')
    expect(await d.dispatch({ type: 'createAgent', slot: s[1], agent: agent(made.toUpperCase()) })).toMatchObject({ kind: 'shared' }); expect(started.size).toBe(1)
    expect(await d.dispatch({ type: 'createAgent', slot: s[1], agent: agent(made), allowShared: true })).toMatchObject({ ok: true })
  })
  it('＋ 依預設格數、設定存檔後完整還原、關閉分頁可復原', async () => {
    const store = new ConfigStore(join(dir, 'config.json'), () => {})
    const d = make(withTab(), (c) => store.save(c as never))
    await d.dispatch({ type: 'saveSettings', patch: { defaultSlots: 5 } }); await d.dispatch({ type: 'addTab' })
    expect(d.config.tabs[1].slots).toHaveLength(5)
    await d.dispatch({ type: 'renameTab', tab: d.config.tabs[1].id, name: '設計' }); await d.dispatch({ type: 'createAgent', slot: d.config.tabs[1].slots[2].id, agent: agent() })
    await d.dispatch({ type: 'moveTab', tab: d.config.tabs[1].id, to: 0 })
    const back = make(store.load()); expect(back.config.tabs).toEqual(d.config.tabs)
    const id = back.config.tabs[0].slots[2].id; expect(back.machines.get(id)!.status).toBe('stopped')
    started.clear(); await back.dispatch({ type: 'continueAll' }); expect(started.get(id)).toBe('claude --continue')
    const t = back.config.tabs[0]; expect(await back.dispatch({ type: 'closeTab', tab: t.id })).toMatchObject({ kind: 'running' })
    await back.dispatch({ type: 'closeTab', tab: t.id, force: true }); expect(killed).toContain(id)
    await back.dispatch({ type: 'reopenTab' }); expect(back.config.tabs[0]).toEqual(t); expect(back.machines.get(id)!.status).toBe('stopped')
  })
  it('未登入會提示；損壞的設定檔會另存', async () => {
    const d = make(); const id = d.config.tabs[0].slots[0].id
    await d.dispatch({ type: 'createAgent', slot: id, agent: agent() }); await new Promise((r) => setTimeout(r)); expect(d.machines.get(id)!.needLogin).toBe(true)
    writeFileSync(join(dir, 'config.json'), '{壞'); const errs: string[] = []
    new ConfigStore(join(dir, 'config.json'), (e) => errs.push(e)).load(); expect(errs).toHaveLength(1); expect(existsSync(join(dir, 'config.json'))).toBe(false)
  })
})
