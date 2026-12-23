import type { Snapshot, UsageWindow } from '../../shared/types'
import { useNow } from './ui'

const hm = (t: number): string => new Date(t).toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit' })
export function UsageBar({ snap }: { snap: Snapshot }) {
  const now = useNow(true, 30_000)
  const [a, b] = snap.settings.usageWarn
  const u = { five_hour: snap.usage.five_hour, seven_day: snap.usage.seven_day }
  const live = (w: UsageWindow | null): UsageWindow | null => (w && w.resetsAt > now ? w : null)
  const five = live(u.five_hour), week = live(u.seven_day)
  if (!five && !week) return <span className="usage" data-test="usage">尚無用量資料</span>
  const part = (label: string, w: UsageWindow | null, reset: (t: number) => string) => w
    ? <span className={w.percent >= b ? 'hot' : w.percent >= a ? 'warm' : ''}>{label} {Math.round(w.percent)}%（{reset(w.resetsAt)}重置）</span>
    : <span>{label} 尚無資料</span>
  const at = Math.max(five?.at ?? 0, week?.at ?? 0)
  return <span className="usage" data-test="usage" title={`資料時間 ${new Date(at).toLocaleString('zh-TW', { hour12: false })}`}>
    {part('5 小時', five, (t) => `${hm(t)} `)}｜{part('本週', week, (t) => (t - now < 20 * 3600_000 ? `${hm(t)} ` : `週${'日一二三四五六'[new Date(t).getDay()]}`))}<small>　{hm(at)} 更新</small>
  </span>
}
