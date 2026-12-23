import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface BeatSlot { id: string; label: string; folder: string; status: string }
/** end：空字串＝還在執行（或異常中止）；quit＝正常結束；shutdown＝電腦關機或登出 */
export interface Beat { run: string; pid: number; at: number; end: '' | 'quit' | 'shutdown'; slots: BeatSlot[] }

export function readBeat(file: string): Beat | null {
  try {
    const b = JSON.parse(readFileSync(file, 'utf8')) as Beat
    return typeof b?.run === 'string' && typeof b.at === 'number' && Array.isArray(b.slots) ? b : null
  } catch { return null }
}
export function writeJson(file: string, v: unknown): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(`${file}.tmp`, JSON.stringify(v), 'utf8')
    renameSync(`${file}.tmp`, file)
  } catch { /* 另一個程序正在讀，下次再寫 */ }
}
export function readJsonFile<T>(file: string): T | null {
  try { return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null } catch { return null }
}

/** 看門狗的判斷：用「自己醒著的時間」累計，電腦休眠不會被當成心跳停止 */
export class Silence {
  private last = ''
  private tickAt: number
  private quietMs = 0
  constructor(private limit: number, private step: number, now: number) { this.tickAt = now }
  /** 回傳 true＝心跳停止超過門檻 */
  tick(mark: string, now: number): boolean {
    const gap = Math.max(0, now - this.tickAt)
    this.tickAt = now
    // 剛從休眠醒來：給主程式重新寫心跳的時間
    if (mark !== this.last || gap > this.step * 6) { this.last = mark; this.quietMs = 0 } else this.quietMs += Math.min(gap, this.step * 2)
    return this.quietMs > this.limit
  }
}

export function lostBody(b: Beat, reason: string): string {
  const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ')
  return `${reason}\n\n最後一次心跳：${new Date(b.at).toLocaleString('zh-TW', { hour12: false })}\n\n**中止當下的格子**\n\n` +
    (b.slots.length ? `| 分頁／備註 | 資料夾 | 狀態 |\n|---|---|---|\n${b.slots.map((s) => `| ${cell(s.label)} | ${cell(s.folder)} | ${s.status} |`).join('\n')}` : '沒有執行中的格子') +
    '\n\n重新開啟 PawDeck 後可以逐格「以 --continue 續接」。'
}
export const LOST_SUBJECT = '【失聯】PawDeck 異常中止'

/** 休眠：以系統事件為準，收不到事件時用計時器的時間跳躍補判 */
export class PowerWatch {
  private at: number | null = null
  private last: number
  private awake = 0
  constructor(now: number, private onWake: (sleptMs: number) => void, private gap = 90_000) { this.last = now }
  get sleeping(): boolean { return this.at !== null }
  suspend(now: number): void { this.at ??= now; this.awake = 0 }
  resume(now: number): void {
    if (this.at === null) return
    const slept = now - this.at
    this.at = null
    this.last = now
    this.onWake(slept)
  }
  tick(now: number): void {
    const d = now - this.last
    this.last = now
    if (this.at !== null) {
      // 有休眠事件卻一直沒收到喚醒事件，而程式已持續運作兩分鐘
      this.awake = d > this.gap ? 0 : this.awake + d
      if (this.awake > 120_000) this.resume(now)
    } else if (d > this.gap) { this.onWake(d) }
  }
}

/** 事件序號：hook 為非同步，跳號後等一段時間仍沒補到才算遺失 */
export class SeqTracker {
  private max = 0
  private missing = new Map<number, number>()
  lost = 0
  private gone = new Set<number>()
  constructor(private graceMs = 15_000) {}
  see(n: number, now: number): void {
    if (!Number.isInteger(n) || n < 1) return
    if (n > this.max) {
      for (let i = Math.max(this.max + 1, n - 1000); i < n; i++) this.missing.set(i, now)
      this.max = n
    } else if (!this.missing.delete(n) && this.gone.delete(n)) this.lost--
  }
  tick(now: number): boolean {
    let more = false
    for (const [n, at] of this.missing) if (now - at > this.graceMs) { this.missing.delete(n); this.gone.add(n); this.lost++; more = true }
    return more
  }
}
