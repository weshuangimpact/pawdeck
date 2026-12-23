import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cleanLimits, normalize } from '../../src/main/config'
import { Deck } from '../../src/main/deck'
import { parseProbe, ProcTree, ResourceAlerts, type Proc } from '../../src/main/resources'
import { capacity, DEFAULT_PER_SLOT, GB, heat, median } from '../../src/shared/resources'
import { withTab } from './util'

const p = (pid: number, ppid: number, born: number, sec = 0, mem = 100, name = `p${pid}`): Proc => ({ pid, ppid, born, cpu: sec * 1e7, mem, name })
const SEC = 1000

describe('行程樹', () => {
  it('解析小程式輸出與電池', () => {
    expect(parseProbe('0|57|0\x1e10\t4\t99\t5\t7\t中文 x.exe\n')).toEqual({ battery: { percent: 57, onBattery: true }, procs: [{ pid: 10, ppid: 4, born: 99, cpu: 5, mem: 7, name: '中文 x.exe' }] })
    expect(parseProbe('1|255|1\x1e1\t0\t0\t0\t0\t\n')!.battery).toBeNull(); expect(parseProbe('\n')).toBeNull()
  })
  it('子孫行程都算進該格，其他格與 PawDeck 本身分開', () => {
    const t = new ProcTree(), base = [p(1, 0, 1), p(10, 1, 2), p(11, 10, 3), p(20, 1, 2), p(99, 1, 2), p(500, 7, 2)]
    t.update(base, { a: 10, b: 20 }, 1, 10 * SEC, 4)
    const r = t.update([p(1, 0, 1, 1), p(10, 1, 2), p(11, 10, 3, 2), p(12, 11, 9, 2, 1000, 'node.exe'), p(20, 1, 2), p(99, 1, 2), p(500, 7, 2, 9)], { a: 10, b: 20 }, 1, 12 * SEC, 4)
    expect(r.slots.a.cpu).toBeCloseTo(50); expect(r.slots.a.mem).toBe(1200); expect(r.slots.b).toMatchObject({ cpu: 0, mem: 100 }) // 4 秒 CPU／(2 秒×4 核)
    expect(r.self.cpu).toBeCloseTo(12.5); expect(r.self.mem).toBe(200); expect(r.slots.a.top[0]).toMatch(/^p11|^node\.exe/)
  })
  it('中間行程先結束，子行程仍算原本那一格；PID 重複使用不誤認；重新啟動後重算', () => {
    const t = new ProcTree(); t.update([p(10, 1, 2), p(11, 10, 3), p(12, 11, 4)], { a: 10 }, 1, SEC, 1)
    expect(t.update([p(10, 1, 2), p(12, 11, 4)], { a: 10 }, 1, 2 * SEC, 1).slots.a.mem).toBe(200)
    expect(t.update([p(10, 1, 2), p(12, 11, 4), p(11, 5, 50)], { a: 10 }, 1, 3 * SEC, 1).slots.a.mem).toBe(200)
    expect(t.update([p(10, 1, 60), p(30, 10, 5), p(12, 11, 4)], { a: 10 }, 1, 4 * SEC, 1).slots.a.mem).toBe(100)
    expect(t.update([p(12, 11, 4)], {}, 1, 5 * SEC, 1).slots).toEqual({})
  })
  it('前 5 個：同名合併', () => {
    const l = [p(10, 1, 2)]; for (let i = 0; i < 9; i++) l.push(p(20 + i, 10, 3, 0, 1e8 * (i + 1), i < 2 ? 'node.exe' : `x${i}`))
    const top = new ProcTree().update(l, { a: 10 }, 1, SEC, 1).slots.a.top; expect(top).toHaveLength(5); expect(top[0]).toContain('x8')
  })
})

describe('警告', () => {
  const L = { cpu: 90, mem: 92, diskGb: 2 }, ok = { cpu: 10, mem: 50, diskFree: 100 * GB }
  it('CPU 要持續 2 分鐘，只提醒一次，恢復後可再觸發', () => {
    const a = new ResourceAlerts(), run = (from: number, to: number, cpu: number): string[] => { const o: string[] = []; for (let s = from; s <= to; s += 2) o.push(...a.check({ ...ok, cpu }, L, s * SEC)); return o }
    expect(run(100, 218, 95)).toEqual([]); expect(run(220, 400, 95)).toEqual(['cpu']); expect(run(402, 410, 88)).toEqual([]); expect(run(412, 700, 95)).toEqual([])
    expect(run(702, 704, 50)).toEqual([]); expect(run(706, 824, 95)).toEqual([]); expect(run(826, 830, 95)).toEqual(['cpu'])
  })
  it('中途降下來或休眠過就重新起算', () => {
    const a = new ResourceAlerts(), hi = { ...ok, cpu: 99 }; const at = (s: number, v = hi) => a.check(v, L, s * SEC)
    for (let s = 0; s < 118; s += 2) at(s); at(118, ok); for (let s = 120; s < 200; s += 2) expect(at(s)).toEqual([]); expect(at(5000)).toEqual([])
  })
  it('記憶體、磁碟、97%', () => {
    const a = new ResourceAlerts(); let n = 0; const at = (v: object) => a.check({ ...ok, ...v }, L, (n += 2) * SEC)
    expect(at({ mem: 91 })).toEqual([]); expect(at({ mem: 93 })).toEqual(['mem']); expect(at({ mem: 93 })).toEqual([]); expect(at({ mem: 98 })).toEqual(['critical']); expect(at({ mem: 98 })).toEqual([])
    expect(at({ mem: 50 })).toEqual([]); expect(at({ mem: 98 })).toEqual(['critical']); expect(at({ diskFree: GB })).toEqual(['disk']); expect(at({ diskFree: 2.2 * GB })).toEqual([]); expect(at({ diskFree: GB })).toEqual([]); at({}); expect(at({ diskFree: GB })).toEqual(['disk']); expect(at({ diskFree: null })).toEqual([])
  })
  it('變色門檻', () => expect([84.9, 85, 94.9, 95].map(heat)).toEqual(['', 'warm', 'warm', 'hot']))
})

describe('容量估算', () => {
  const r = (used: number, cpuHeld = 10) => ({ memUsed: used * GB, memTotal: 16 * GB, cpuHeld })
  it('以執行中各格的中位數計算，保留 15%', () => {
    expect(median([3, 1, 2])).toBe(2); expect(median([1, 2, 3, 10])).toBe(2.5)
    expect(capacity(r(8), [GB, 1.2 * GB, 5 * GB])).toMatchObject({ more: 4, per: 1.2 * GB, measured: true, reasons: [] }) // (8−2.4)/1.2
    expect(capacity(r(8), [])).toMatchObject({ more: 3, per: DEFAULT_PER_SLOT, measured: false }); expect(capacity(r(15), [GB]).more).toBe(0)
  })
  it('超過門檻的理由', () => {
    expect(capacity(r(13.4), [GB]).reasons).toEqual([]); expect(capacity(r(13.5), [GB]).reasons).toHaveLength(1); expect(capacity(r(2, 90), [GB]).reasons[0]).toContain('CPU'); expect(capacity(r(15, 99), [GB]).reasons).toHaveLength(2)
  })
})

describe('設定與界線', () => {
  it('舊設定檔補上預設值，門檻夾在合理範圍', () => {
    const old = JSON.parse(JSON.stringify(withTab())); delete old.settings.resource; delete old.settings.channels.resource
    expect(normalize(old).settings).toMatchObject({ resource: { cpu: 90, mem: 92, diskGb: 2 }, channels: { resource: 'pet', done: 'both' } }); expect(cleanLimits({ cpu: 5, mem: 500, diskGb: NaN })).toEqual({ cpu: 50, mem: 99, diskGb: 2 })
  })
  it('閒置格子只列出，不動作', async () => {
    const killed: string[] = [], c = withTab(), s = c.tabs[0].slots
    const d = new Deck(c, { save: () => {}, changed: () => {}, slotEnv: () => ({}), pty: { start: () => {}, kill: (i: string) => killed.push(i), write: () => {}, recent: () => '' }, hooks: { status: () => ({ installed: true, partial: false, issues: [], path: '' }) } } as never)
    const now = Date.now(); s.forEach((x, i) => { x.agent = { note: `${i}`, color: 0, cwd: 'C:\\', command: '', email: true }; Object.assign(d.machines.get(x.id)!, { alive: true, status: ['idle', 'working', 'waiting', 'waiting'][i], statusSince: now - [0, 0, 31, 5][i] * 60_000 }) })
    expect(d.idleSlots(now)).toEqual([s[0].id, s[2].id]); expect(killed).toEqual([])
  })
  it('監控程式碼沒有任何關閉格子或結束行程的路徑', () => {
    for (const f of ['src/main/resources.ts', 'src/main/sysProbe.ts', 'src/shared/resources.ts', 'src/renderer/src/Resources.tsx', 'native/sysinfo.cs']) expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bkill|terminateprocess|taskkill|closeSlot|closeTab|stop-process|openprocess|useAct|dispatch/i)
    const wire = /const resourceAlert[\s\S]*?ipcMain\.handle\('resources'/.exec(readFileSync('src/main/index.ts', 'utf8'))![0]; expect(wire).not.toMatch(/kill|dispatch|\.run\(|closeSlot/)
  })
})
