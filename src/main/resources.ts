import { statfs } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import { GB, memPercent, size, weight, type ResourceLimits, type ResourceSnapshot, type SlotUsage, type SysPoint, type Usage } from '../shared/resources'

export interface Proc { pid: number; ppid: number; born: number; cpu: number; mem: number; name: string }
export interface Probe { procs: Proc[]; battery: ResourceSnapshot['battery'] }

export function parseProbe(line: string): Probe | null {
  const [head, ...rows] = line.trimEnd().split('\x1e')
  if (!rows.length) return null
  const [ac, pct, none] = head.split('|').map(Number)
  return {
    battery: head && !none && ac !== 255 ? { percent: pct <= 100 ? pct : null, onBattery: ac === 0 } : null,
    procs: rows.map((r) => { const [pid, ppid, born, cpu, mem, name] = r.split('\t'); return { pid: +pid, ppid: +ppid, born: +born, cpu: +cpu, mem: +mem, name } })
  }
}

const HISTORY = 5 * 60_000
/** 兩次取樣隔太久（休眠、程式卡住）就不能算「持續」 */
const GAP = 45_000

/** 把行程歸到各格：根行程底下的整棵樹。中間的行程先結束時，子行程仍算在原本那一格 */
export class ProcTree {
  private last = new Map<string, number>()
  private lastAt = 0
  private owner = new Map<string, string>()
  private roots = new Map<string, string>()

  update(procs: Proc[], roots: Record<string, number>, self: number, now: number, cores: number): { slots: Record<string, SlotUsage>; self: Usage } {
    const id = (p: Proc): string => `${p.pid}:${p.born}`
    const byPid = new Map(procs.map((p) => [p.pid, p]))
    const kids = new Map<number, Proc[]>()
    for (const p of procs) {
      const parent = byPid.get(p.ppid)
      // PID 會被重複使用：比子行程還晚出生的不是真正的父行程
      if (!parent || parent.born > p.born || parent === p) continue
      const l = kids.get(p.ppid)
      if (l) l.push(p); else kids.set(p.ppid, [p])
    }
    // 該格換了新的 PowerShell：上一輪的歸屬作廢
    for (const slot of [...this.roots.keys()]) if (!(slot in roots)) this.forget(slot)
    for (const [slot, pid] of Object.entries(roots)) {
      const p = byPid.get(pid), key = p ? id(p) : ''
      if (this.roots.get(slot) !== key) this.forget(slot)
      if (p) this.roots.set(slot, key)
    }
    const owner = new Map<string, string>()
    const claim = (p: Proc, who: string): void => {
      const stack = [p]
      for (let x = stack.pop(); x; x = stack.pop()) {
        if (owner.has(id(x))) continue
        owner.set(id(x), who)
        stack.push(...(kids.get(x.pid) ?? []))
      }
    }
    for (const [slot, pid] of Object.entries(roots)) { const p = byPid.get(pid); if (p) claim(p, slot) }
    for (const p of procs) { const old = this.owner.get(id(p)); if (old && !owner.has(id(p))) claim(p, old) }
    const me = byPid.get(self)
    if (me) claim(me, '')
    this.owner = new Map([...owner].filter(([, who]) => who))

    const span = (now - this.lastAt) * 10_000 * cores, first = !this.lastAt
    const next = new Map<string, number>(), sum = new Map<string, { u: Usage; by: Map<string, Usage> }>()
    for (const p of procs) {
      const key = id(p), who = owner.get(key)
      next.set(key, p.cpu)
      if (who === undefined) continue
      // 上次取樣之後才出現的行程，累計時間全部算在這一段
      const cpu = first || span <= 0 ? 0 : Math.min(100, Math.max(0, p.cpu - (this.last.get(key) ?? 0)) / span * 100)
      const s = sum.get(who) ?? { u: { cpu: 0, mem: 0 }, by: new Map<string, Usage>() }
      const n = s.by.get(p.name) ?? { cpu: 0, mem: 0 }
      n.cpu += cpu; n.mem += p.mem; s.u.cpu += cpu; s.u.mem += p.mem
      s.by.set(p.name, n); sum.set(who, s)
    }
    this.last = next
    this.lastAt = now
    const total = totalmem(), slots: Record<string, SlotUsage> = {}
    for (const [who, { u, by }] of sum) if (who) slots[who] = { cpu: Math.min(100, u.cpu), mem: u.mem, top: [...by].sort((a, b) => weight(b[1], total) - weight(a[1], total)).slice(0, 5).map(([name, v]) => `${name}　CPU ${Math.round(v.cpu)}%｜${size(v.mem)}`) }
    return { slots, self: sum.get('')?.u ?? { cpu: 0, mem: 0 } }
  }

  private forget(slot: string): void {
    this.roots.delete(slot)
    for (const [k, v] of this.owner) if (v === slot) this.owner.delete(k)
  }
}

export type AlertKind = 'cpu' | 'mem' | 'disk' | 'critical'
/** 各門檻只觸發一次，回到正常（低於門檻 3 個百分點，磁碟高 0.5 GB）後才會再觸發 */
export class ResourceAlerts {
  private fired = new Set<AlertKind>()
  private cpuSince: number | null = null
  private last = 0

  check(v: { cpu: number | null; mem: number; diskFree: number | null }, limit: ResourceLimits, now: number): AlertKind[] {
    const out: AlertKind[] = []
    const step = (k: AlertKind, bad: boolean, good: boolean): void => {
      if (bad && !this.fired.has(k)) { this.fired.add(k); out.push(k) } else if (good) this.fired.delete(k)
    }
    if (now - this.last > GAP) this.cpuSince = null
    this.last = now
    if (v.cpu === null || v.cpu < limit.cpu) this.cpuSince = null
    else this.cpuSince ??= now
    step('cpu', this.cpuSince !== null && now - this.cpuSince >= 120_000, v.cpu !== null && v.cpu < limit.cpu - 3)
    const critical = Math.max(97, limit.mem)
    step('critical', v.mem >= critical, v.mem < critical - 3)
    step('mem', v.mem >= limit.mem, v.mem < limit.mem - 3)
    if (v.diskFree !== null) step('disk', v.diskFree < limit.diskGb * GB, v.diskFree > (limit.diskGb + .5) * GB)
    // 一口氣衝到 97% 時只說比較要緊的那一則
    return out.includes('critical') ? out.filter((k) => k !== 'mem') : out
  }
}

export interface MonitorDeps {
  /** 各格 PowerShell 的 PID */
  roots: () => Record<string, number>
  root: () => string
  limits: () => ResourceLimits
  probe: () => Promise<Probe | null>
  alert: (kind: AlertKind, r: ResourceSnapshot) => void
  push: (r: ResourceSnapshot) => void
  /** 測試用：以假資料取代整機讀數 */
  fake?: () => { cpu?: number; mem?: number; diskFree?: number } | null
}

const cpuTimes = (): { idle: number; total: number } => {
  let idle = 0, total = 0
  for (const c of cpus()) { idle += c.times.idle; total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle }
  return { idle, total }
}

/** 只讀取與提醒：這裡沒有任何能關閉格子或結束行程的管道 */
export class ResourceMonitor {
  private r: ResourceSnapshot = { at: 0, cpu: null, cpuHeld: 0, memUsed: totalmem() - freemem(), memTotal: totalmem(), cores: cpus().length, disk: null, battery: null, slots: {}, self: null, history: [] }
  private prev = cpuTimes()
  private raw: SysPoint[] = []
  private tree = new ProcTree()
  private alerts = new ResourceAlerts()
  private visible = true
  private timers: NodeJS.Timeout[] = []
  private probing = false

  constructor(private d: MonitorDeps) {}

  snapshot(): ResourceSnapshot { return this.r }

  start(): void { this.schedule(); this.system(); void this.procs(); void this.disk() }
  stop(): void { this.timers.forEach(clearInterval); this.timers = [] }

  setVisible(v: boolean): void {
    if (v === this.visible) return
    this.visible = v
    if (!this.timers.length) return
    this.stop()
    this.schedule()
    if (v) { this.system(); void this.procs() }
  }

  private schedule(): void {
    const slow = !this.visible
    this.timers = [setInterval(() => this.system(), slow ? 15_000 : 2000), setInterval(() => void this.procs(), slow ? 15_000 : 5000), setInterval(() => void this.disk(), 30_000)]
  }

  private system(): void {
    const now = Date.now(), t = cpuTimes(), fake = this.d.fake?.() ?? null
    const total = t.total - this.prev.total
    const ready = total > 0 && this.r.at > 0
    const cpu = fake?.cpu ?? (ready ? Math.min(100, Math.max(0, (1 - (t.idle - this.prev.idle) / total) * 100)) : null)
    const memTotal = totalmem(), memUsed = fake?.mem !== undefined ? memTotal * fake.mem / 100 : memTotal - freemem()
    const dt = now - this.r.at
    this.prev = t
    let smooth = this.r.cpu
    if (cpu !== null) {
      smooth = smooth === null || dt > GAP ? cpu : smooth + (cpu - smooth) * (1 - Math.exp(-dt / 3000))
      if (dt > GAP) this.raw = []
      this.raw = [...this.raw.filter((p) => now - p.at < 10_500), { at: now, cpu, mem: 0 }]
    }
    const held = this.raw.length >= 3 || !this.visible ? this.raw.reduce((n, p) => n + p.cpu, 0) / Math.max(1, this.raw.length) : 0
    const mem = memUsed / memTotal * 100
    const history = smooth === null ? this.r.history : [...this.r.history.filter((p) => now - p.at < HISTORY), { at: now, cpu: smooth, mem }]
    const disk = fake?.diskFree !== undefined ? { root: this.r.disk?.root ?? this.d.root(), free: fake.diskFree * GB } : this.r.disk
    this.r = { ...this.r, at: now, cpu: smooth, cpuHeld: held, memUsed, memTotal, history, disk }
    for (const k of this.alerts.check({ cpu: smooth, mem: memPercent(this.r), diskFree: disk?.free ?? null }, this.d.limits(), now)) this.d.alert(k, this.r)
    if (this.visible) this.d.push(this.r)
  }

  private async procs(): Promise<void> {
    if (this.probing) return
    this.probing = true
    try {
      const p = await this.d.probe()
      if (!p) { this.r = { ...this.r, slots: {}, self: null }; return }
      const { slots, self } = this.tree.update(p.procs, this.d.roots(), process.pid, Date.now(), this.r.cores)
      this.r = { ...this.r, slots, self, battery: p.battery }
    } finally { this.probing = false }
  }

  private async disk(): Promise<void> {
    const root = this.d.root()
    if (!root) { this.r = { ...this.r, disk: null }; return }
    try { const s = await statfs(root); this.r = { ...this.r, disk: { root, free: s.bavail * s.bsize } } } catch { this.r = { ...this.r, disk: null } }
  }
}
