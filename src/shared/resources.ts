/** 硬體資源：畫面與主程式共用的型別與純計算。所有百分比都是佔整台電腦的比例 */
export interface Usage { cpu: number; mem: number }
export interface SlotUsage extends Usage { /** 最耗資源的行程名稱，前 5 個 */ top: string[] }
export interface SysPoint { at: number; cpu: number; mem: number }
export interface ResourceSnapshot {
  at: number
  /** 平滑後的整機 CPU；還沒有數字時為 null */
  cpu: number | null
  /** 最近約 10 秒的平均，用來判斷「持續」 */
  cpuHeld: number
  memUsed: number
  memTotal: number
  cores: number
  disk: { root: string; free: number } | null
  battery: { percent: number | null; onBattery: boolean } | null
  slots: Record<string, SlotUsage>
  self: Usage | null
  /** 最近 5 分鐘 */
  history: SysPoint[]
}
export interface ResourceLimits { cpu: number; mem: number; diskGb: number }

export const GB = 1024 ** 3
/** 沒有 agent 在跑時的每格預設估計，刻意抓高一點 */
export const DEFAULT_PER_SLOT = 1.5 * GB
const RESERVE = .15
export const gb = (n: number): string => (n / GB).toFixed(n >= 100 * GB ? 0 : 1)
export const size = (n: number): string => (n >= GB * .95 ? `${gb(n)} GB` : `${Math.round(n / 1024 ** 2)} MB`)
export const memPercent = (r: Pick<ResourceSnapshot, 'memUsed' | 'memTotal'>): number => (r.memTotal ? r.memUsed / r.memTotal * 100 : 0)
export const heat = (p: number): '' | 'warm' | 'hot' => (p >= 95 ? 'hot' : p >= 85 ? 'warm' : '')
export const slotText = (u: Usage): string => `CPU ${Math.round(u.cpu)}%｜${size(u.mem)}`

export function median(v: number[]): number {
  const s = [...v].sort((a, b) => a - b), m = s.length >> 1
  return s.length ? s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 : 0
}

export interface Capacity { more: number; per: number; measured: boolean; reasons: string[] }
/** 估計還能再開幾格。agents＝執行中各 agent 格的記憶體 */
export function capacity(r: Pick<ResourceSnapshot, 'memUsed' | 'memTotal' | 'cpuHeld'>, agents: number[]): Capacity {
  const measured = agents.length > 0, per = measured ? Math.max(median(agents), 100 * 1024 ** 2) : DEFAULT_PER_SLOT
  const more = Math.max(0, Math.floor((r.memTotal - r.memUsed - r.memTotal * RESERVE) / per))
  const after = (r.memUsed + per) / r.memTotal * 100, reasons: string[] = []
  if (after > 90) reasons.push(`再開一格後記憶體預估會到 ${Math.min(100, Math.round(after))}%`)
  if (r.cpuHeld >= 90) reasons.push(`CPU 已持續在 ${Math.round(r.cpuHeld)}%`)
  return { more, per, measured, reasons }
}
/** 綜合排序：CPU 與記憶體各以佔整台電腦的比例相加 */
export const weight = (u: Usage, memTotal: number): number => u.cpu + (memTotal ? u.mem / memTotal * 100 : 0)
