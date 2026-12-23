import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { appendActivity } from '../../src/main/activity'
import { ConfigStore, defaultConfig, normalize } from '../../src/main/config'
import { Deck, LOGIN_ID } from '../../src/main/deck'
import { parseActivity, RecentProjects } from '../../src/main/recent'
import { mailState, needsHome, steps } from '../../src/shared/ready'
import type { AgentConfig, AuthState, Config } from '../../src/shared/types'
import { withTab } from './util'

let dir: string, started: [string, string][], auth: AuthState, sent: () => Promise<void>
const agent = (cwd: string, note = 'n', command = 'claude --model opus'): AgentConfig => ({ note, color: 3, cwd, command, email: true })
const make = (config: Config = defaultConfig(), save = (_: unknown) => {}) => new Deck(config, {
  save, changed: () => {}, slotEnv: () => ({}), effect: () => {}, encrypt: (s) => s, testMail: () => sent(), log: () => {}, notify: () => {}, warn: () => {}, helperCommand: () => 'claude',
  extra: () => ({ awake: false, usage: { five_hour: null, seven_day: null }, unread: 0, alert: null, recent: [], paths: { data: '', config: '', logs: '' } }),
  pty: { start: (id, o) => { started.push([id, o.command]) }, kill: () => {}, write: () => {}, recent: () => '' },
  hooks: { status: () => ({ installed: false, partial: false, issues: [], path: '' }) } as never, readAuth: async () => auth
})
const sub = (n: string): string => { const p = join(dir, n); mkdirSync(p, { recursive: true }); return p }
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'ad-home-')); started = []; auth = { checked: true, loggedIn: true }; sent = async () => {} })

describe('0 個分頁', () => {
  it('全新安裝沒有分頁；關掉最後一個不再補空白分頁，存檔重讀仍是 0 個', async () => {
    expect(defaultConfig().tabs).toEqual([])
    const store = new ConfigStore(join(dir, 'config.json'), () => {}), d = make(withTab(), (c) => store.save(c as Config)), id = d.config.tabs[0].id
    expect(await d.dispatch({ type: 'closeTab', tab: id })).toEqual({ ok: true })
    expect(d.config).toMatchObject({ tabs: [], activeTab: '' }); expect(store.load()).toMatchObject({ tabs: [], activeTab: '' })
    await d.dispatch({ type: 'reopenTab' }); expect(d.config.activeTab).toBe(id)
  })
  it('最後一個分頁有執行中的 agent 要先確認', async () => {
    const d = make(withTab()), t = d.config.tabs[0]; await d.dispatch({ type: 'createAgent', slot: t.slots[0].id, agent: agent(dir) })
    expect(await d.dispatch({ type: 'closeTab', tab: t.id })).toMatchObject({ kind: 'running' }); expect(d.config.tabs).toHaveLength(1)
    await d.dispatch({ type: 'closeTab', tab: t.id, force: true }); expect(d.config.tabs).toHaveLength(0)
  })
  it('沒有分頁時其他動作不出錯', async () => {
    const d = make(); d.tick(); d.slept(60_000); expect(d.busySlots()).toEqual([]); expect(d.summary()).toEqual([])
    expect(await d.dispatch({ type: 'continueAll' })).toEqual({ ok: true }); expect(await d.dispatch({ type: 'addTab' })).toMatchObject({ ok: true }); expect(d.config.activeTab).toBe(d.config.tabs[0].id)
  })
})

describe('從首頁開始工作', () => {
  it('新任務開在新分頁；失敗或待確認時不留下空分頁', async () => {
    const d = make(); await d.dispatch({ type: 'setWorkRoot', path: dir })
    const r = await d.dispatch({ type: 'openAgent', newTask: '影片', agent: agent('', '') }); expect(r).toMatchObject({ ok: true }); expect(d.config.tabs).toHaveLength(1)
    expect(d.config.tabs[0].slots[0]).toMatchObject({ id: (r as { id: string }).id, agent: { cwd: join(dir, '影片'), note: '影片' } })
    expect(await d.dispatch({ type: 'openAgent', newTask: '影片', agent: agent('', '') })).toMatchObject({ ok: false })
    expect(await d.dispatch({ type: 'openAgent', agent: agent(join(dir, '影片')) })).toMatchObject({ kind: 'shared' })
    expect(d.config.tabs).toHaveLength(1); expect(d.config.activeTab).toBe(d.config.tabs[0].id); expect(d.machines.size).toBe(4 + 2)
  })
  it('最近的專案：目前分頁有空格用空格，否則開新分頁；已有停著的格子就用那一格', async () => {
    const d = make(), a = sub('甲'), b = sub('乙')
    expect(await d.dispatch({ type: 'openRecent', cwd: a, note: '甲案', resume: true })).toMatchObject({ ok: true })
    expect(started.at(-1)![1]).toBe('claude --continue'); expect(d.config.tabs[0].slots[0].agent).toMatchObject({ cwd: a, note: '甲案', command: 'claude' })
    await d.dispatch({ type: 'openRecent', cwd: b, note: '', resume: false }); expect(started.at(-1)![1]).toBe('claude'); expect(d.config.tabs).toHaveLength(1); expect(d.config.tabs[0].slots[1].agent!.cwd).toBe(b)
    expect(await d.dispatch({ type: 'openRecent', cwd: a, note: '', resume: true })).toMatchObject({ kind: 'shared' })
    const own = make({ ...withTab() }); const s = own.config.tabs[0].slots[2]; s.agent = agent(a, '原備註'); await own.dispatch({ type: 'addTab' })
    expect(await own.dispatch({ type: 'openRecent', cwd: a, note: 'x', resume: true })).toEqual({ ok: true, id: s.id })
    expect(started.at(-1)).toEqual([s.id, 'claude --continue --model opus']); expect(s.agent.note).toBe('原備註'); expect(own.config.activeTab).toBe(own.config.tabs[0].id)
    expect(await own.dispatch({ type: 'openRecent', cwd: join(dir, '不存在'), note: '', resume: true })).toMatchObject({ ok: false })
  })
  it('預設指令是 PowerShell 時，續接仍用 claude', async () => {
    const d = make(); d.config.settings.defaultCommand = ''; d.config.settings.model = 'haiku'
    await d.dispatch({ type: 'openRecent', cwd: dir, note: '', resume: true }); expect(started[0][1]).toBe('claude --continue --model haiku')
  })
})

describe('開始使用', () => {
  it('四個步驟的狀態與啟動頁', async () => {
    const d = make(); expect(steps(d.snapshot())).toEqual({ account: 'checking', root: 'need', hooks: 'need', mail: 'need' }); expect(needsHome(d.snapshot())).toBe(true)
    const base = { ...withTab(), hasSmtpPassword: false, hooks: { installed: true, partial: false, issues: [], path: '' }, auth: { checked: false, loggedIn: false } as AuthState }
    base.settings = { ...base.settings, workRoot: dir, emailEnabled: false }
    expect(needsHome(base)).toBe(false); expect(needsHome({ ...base, tabs: [] })).toBe(true)
    expect(needsHome({ ...base, auth: { checked: true, loggedIn: false } })).toBe(true); expect(needsHome({ ...base, auth: { checked: false, loggedIn: false, error: '找不到' } })).toBe(true)
  })
  it('Email：未設定 → 未測試 → 成功；改設定後要重測；失敗不算成功', async () => {
    const d = make(), st = () => mailState(d.config.settings, !!d.config.smtpPasswordEnc), smtp = { ...d.config.settings.smtp, host: 'h', user: 'u', to: 'a@example.com' }
    expect(st()).toBe('none'); await d.dispatch({ type: 'saveSettings', patch: { smtp } }); expect(st()).toBe('password')
    await d.dispatch({ type: 'setSmtpPassword', password: 'x' }); expect(st()).toBe('untested')
    sent = async () => { throw new Error('連不上') }; expect(await d.dispatch({ type: 'sendTestMail' })).toMatchObject({ ok: false }); expect(st()).toBe('untested')
    sent = async () => {}; await d.dispatch({ type: 'sendTestMail' }); expect(st()).toBe('ok')
    await d.dispatch({ type: 'saveSettings', patch: { smtp } }); expect(st()).toBe('ok'); await d.dispatch({ type: 'saveSettings', patch: { smtp: { ...smtp, host: 'h2' } } }); expect(st()).toBe('untested')
    await d.dispatch({ type: 'saveSettings', patch: { emailEnabled: false } }); expect(st()).toBe('skipped')
  })
  it('內嵌登入：結束後更新狀態，成功就收起，失敗留著', async () => {
    auth = { checked: true, loggedIn: false }; const d = make(); await d.dispatch({ type: 'startLogin' }); expect(started).toEqual([[LOGIN_ID, 'claude auth login; exit']])
    d.ptyExit(LOGIN_ID); await new Promise((r) => setTimeout(r)); expect(d.snapshot().login.status).toBe('ended')
    await d.dispatch({ type: 'startLogin' }); auth = { checked: true, loggedIn: true, email: 'a@b' }; d.ptyExit(LOGIN_ID); await new Promise((r) => setTimeout(r))
    expect(d.snapshot()).toMatchObject({ auth: { email: 'a@b' }, login: { status: 'stopped', alive: false } })
  })
})

describe('最近的專案', () => {
  it('讀活動紀錄：同資料夾只留最新、內文假標頭不誤判、已刪除的不列', async () => {
    const act = join(dir, 'act'), a = sub('甲'), b = sub('乙'), gone = sub('刪'), at = new Date(2026, 10, 30, 9, 5, 7).getTime()
    appendActivity(act, { tab: 'T', note: '舊', cwd: a, start: null, end: at, body: '舊的' })
    appendActivity(act, { tab: 'T', note: '乙／二', cwd: b, start: at, end: at + 1000, body: '\n# **標題** 完成\n第二行\n<!-- pawdeck:begin -->\n## 假的' })
    appendActivity(act, { tab: 'T', note: '', cwd: gone, start: at, end: at + 2000, body: 'x' })
    appendActivity(act, { tab: 'T', note: '', cwd: a, start: at, end: at + 86_400_000 * 2, body: '| 表 |' }); rmSync(gone, { recursive: true })
    const r = new RecentProjects(); await r.load(act)
    expect(r.list()).toEqual([{ cwd: a, note: '', at: at + 86_400_000 * 2, text: '表 |' }, { cwd: b, note: '乙／二', at: at + 1000, text: '標題** 完成' }])
    expect(parseActivity('亂七八糟')).toEqual([]); await new RecentProjects().load(join(dir, '沒有'))
  })
})

describe('從 1.0.0 升級', () => {
  it('設定、分頁與格子保留；補上回首頁快捷鍵且不搶已自訂的按鍵', () => {
    const old = { version: 1, smtpPasswordEnc: 'ENC', activeTab: 't2', bounds: { x: 1, y: 2, width: 900, height: 700, maximized: false },
      settings: { ...defaultConfig().settings, mailOkAt: undefined, setupDone: true, workRoot: dir, defaultSlots: 6, shortcuts: { newTab: 'Ctrl+Shift+N', nextTab: 'Ctrl+Tab' } },
      tabs: [{ id: 't1', name: '設計', cols: 2, slots: [{ id: 's1', agent: agent(dir, '影片') }, { id: 's2', agent: null }] }, { id: 't2', name: '遊戲', cols: 0, slots: [{ id: 's3', agent: null }] }] }
    writeFileSync(join(dir, 'c.json'), JSON.stringify(old)); const c = new ConfigStore(join(dir, 'c.json'), () => {}).load()
    expect(c.tabs).toEqual(old.tabs); expect(c).toMatchObject({ activeTab: 't2', smtpPasswordEnc: 'ENC', bounds: old.bounds, settings: { workRoot: dir, defaultSlots: 6, mailOkAt: 0, shortcuts: { newTab: 'Ctrl+Shift+N', home: 'Ctrl+Shift+H' } } })
    expect(normalize({ settings: { ...defaultConfig().settings, shortcuts: { zoom: 'Ctrl+Shift+H' } } } as never).settings.shortcuts).toMatchObject({ zoom: 'Ctrl+Shift+H', home: '' })
  })
})
