import type { UsageSnapshot, UsageWindow, WindowKey } from '../shared/types'

export const WINDOW_NAME: Record<WindowKey, string> = { five_hour: '5 小時', seven_day: '每週' }
const KEYS: WindowKey[] = ['five_hour', 'seven_day']
/** 同一時間窗的 resets_at 可能有些微誤差 */
const SAME = 10 * 60_000

export interface UsageEvent { kind: 'warn' | 'exhausted' | 'restored'; key: WindowKey; percent: number; resetsAt: number; limited?: boolean }
interface Fired { resetsAt: number; level: number }
export interface UsageState { windows: UsageSnapshot; fired: Partial<Record<WindowKey, Fired>> }

/** 整個帳號共用的用量。只吃 status line 的 rate_limits，沒有資料就是 null */
export class UsageTracker {
  constructor(private state: UsageState = { windows: { five_hour: null, seven_day: null }, fired: {} }, private thresholds: () => [number, number]) {}

  snapshot(): UsageSnapshot { return this.state.windows }
  dump(): UsageState { return this.state }

  update(json: unknown, now: number): { changed: boolean; events: UsageEvent[] } {
    const events = this.tick(now)
    const rl = (json as { rate_limits?: Record<string, { used_percentage?: unknown; resets_at?: unknown }> } | null)?.rate_limits
    let changed = events.length > 0
    for (const key of KEYS) {
      const w = rl?.[key]
      if (typeof w?.used_percentage !== 'number' || typeof w.resets_at !== 'number' || !Number.isFinite(w.used_percentage)) continue
      const next: UsageWindow = { percent: Math.max(0, w.used_percentage), resetsAt: w.resets_at * 1000, at: now }
      if (next.resetsAt <= now) continue
      const cur = this.state.windows[key]
      if (cur) {
        // 閒置中的 session 會重送舊資料：較早的時間窗，或同一窗內較低的數字都不採用
        if (next.resetsAt < cur.resetsAt - SAME) continue
        if (Math.abs(next.resetsAt - cur.resetsAt) <= SAME && next.percent < cur.percent) continue
      }
      this.state.windows = { ...this.state.windows, [key]: next }
      changed = true
      events.push(...this.check(key, next))
    }
    return { changed, events }
  }

  private check(key: WindowKey, w: UsageWindow, limited = false): UsageEvent[] {
    const [a, b] = this.thresholds()
    const level = limited || w.percent >= 100 ? 100 : w.percent >= b ? b : w.percent >= a ? a : 0
    let f = this.state.fired[key]
    if (f && w.resetsAt > f.resetsAt + SAME) f = undefined
    if (!level || (f && f.level >= level)) return []
    this.state.fired[key] = { resetsAt: w.resetsAt, level }
    return [{ kind: level === 100 ? 'exhausted' : 'warn', key, percent: w.percent, resetsAt: w.resetsAt, ...(limited ? { limited } : {}) }]
  }

  /** Claude Code 回報被限流：以目前較滿的時間窗為準 */
  limited(now: number): UsageEvent[] {
    const best = KEYS.map((k) => [k, this.state.windows[k]] as const).filter((x): x is [WindowKey, UsageWindow] => !!x[1] && x[1].resetsAt > now).sort((x, y) => y[1].percent - x[1].percent)[0]
    // 用量明顯還夠時是暫時性限流，不是額度用盡
    return best && best[1].percent >= 90 ? this.check(best[0], best[1], true) : []
  }

  /** 過了重置時間就移除舊數字；曾經警告過才通知恢復 */
  tick(now: number): UsageEvent[] {
    const events: UsageEvent[] = []
    for (const key of KEYS) {
      const w = this.state.windows[key]
      if (w && w.resetsAt <= now) this.state.windows = { ...this.state.windows, [key]: null }
      const f = this.state.fired[key]
      if (f && f.resetsAt <= now) { delete this.state.fired[key]; events.push({ kind: 'restored', key, percent: 0, resetsAt: f.resetsAt }) }
    }
    return events
  }
}

export function clock(t: number, now = Date.now()): string {
  const d = new Date(t), hm = d.toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit' })
  return new Date(now).toDateString() === d.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()}（週${'日一二三四五六'[d.getDay()]}）${hm}`
}

export function usageText(e: UsageEvent): string {
  const name = WINDOW_NAME[e.key], p = Math.round(e.percent)
  if (e.kind === 'restored') return `Claude ${name}額度已恢復`
  if (e.kind === 'exhausted') return `Claude ${name}額度用盡${e.limited ? '（已被限流）' : ''}，${clock(e.resetsAt)} 重置`
  return `Claude ${name}用量 ${p}%，${clock(e.resetsAt)} 重置`
}
export function usageSubject(e: UsageEvent): string {
  const n = WINDOW_NAME[e.key]
  return e.kind === 'restored' ? `【額度恢復】Claude 帳號｜${n}額度已重置` : e.kind === 'exhausted' ? `【額度用盡】Claude 帳號｜${n}額度用盡` : `【用量警告】Claude 帳號｜${n}用量 ${Math.round(e.percent)}%`
}
export function usageBody(u: UsageSnapshot, working: string[]): string {
  const row = (k: WindowKey): string => { const w = u[k]; return `| ${WINDOW_NAME[k]} | ${w ? `${Math.round(w.percent)}%` : '尚無用量資料'} | ${w ? clock(w.resetsAt) : '—'} | ${w ? clock(w.at) : '—'} |` }
  return `| 時間窗 | 用量 | 重置時間 | 資料時間 |\n|---|---|---|---|\n${row('five_hour')}\n${row('seven_day')}\n\n**目前工作中的格子**\n\n${working.length ? working.map((w) => `- ${w}`).join('\n') : '無'}`
}
