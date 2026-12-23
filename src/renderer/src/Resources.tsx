import { useContext, useState, useSyncExternalStore } from 'react'
import { capacity, gb, heat, memPercent, size, slotText, weight, type ResourceSnapshot, type SysPoint } from '../../shared/resources'
import { baseName } from '../../shared/layout'
import { SnapContext } from './ui'

// 每 2 秒更新一次，獨立於主要快照，只有用到的元件會重畫
let latest: ResourceSnapshot | null = null
const subs = new Set<() => void>()
const set = (r: ResourceSnapshot): void => { latest = r; subs.forEach((f) => f()) }
window.deck.onResources(set)
void window.deck.resources().then((r) => { if (!latest) set(r) })
const subscribe = (f: () => void): (() => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useResources = (): ResourceSnapshot | null => useSyncExternalStore(subscribe, () => latest)

export function ResourceBar() {
  const r = useResources()
  if (!r || r.cpu === null) return null
  const m = memPercent(r)
  return <span className="usage" data-test="resources" title="這台電腦的 CPU 與記憶體">
    <span className={heat(r.cpuHeld)} data-test="res-cpu-now">CPU {Math.round(r.cpu)}%</span>｜<span className={heat(m)} data-test="res-mem-now">記憶體 {gb(r.memUsed)} / {gb(r.memTotal)} GB（{Math.round(m)}%）</span>
  </span>
}

/** 一格（整棵行程樹）的用量 */
export function SlotResource({ id }: { id: string }) {
  const u = useSyncExternalStore(subscribe, () => latest?.slots[id])
  if (!u) return null
  return <span className="slotres" data-res={id} title={`這一格與它啟動的所有程式，最耗資源的：\n${u.top.join('\n')}`}><span className="full">CPU </span>{slotText(u).slice(4)}</span>
}

const SPAN = 5 * 60_000
/** 最近 5 分鐘的單線圖，刻度固定 0–100% */
function Plot({ title, points, pick, now, value }: { title: string; points: SysPoint[]; pick: (p: SysPoint) => number; now: number; value: string }) {
  const [hover, setHover] = useState<SysPoint | null>(null)
  const x = (t: number): number => Math.max(0, 100 - (now - t) / SPAN * 100)
  // 中間有空檔（休眠）就斷開，不連線
  const path = points.map((p, i) => `${i && p.at - points[i - 1].at < 45_000 ? 'L' : 'M'}${x(p.at).toFixed(2)} ${(100 - pick(p)).toFixed(2)}`).join('')
  const move = (e: React.PointerEvent<HTMLDivElement>): void => {
    const b = e.currentTarget.getBoundingClientRect(), t = now - SPAN * (1 - (e.clientX - b.left) / b.width)
    setHover(points.reduce<SysPoint | null>((best, p) => (!best || Math.abs(p.at - t) < Math.abs(best.at - t) ? p : best), null))
  }
  return <div className="plot">
    <h3>{title}<b>{value}</b></h3>
    <div className="plotbox" role="img" aria-label={`${title}最近 5 分鐘，目前 ${value}`} onPointerMove={move} onPointerLeave={() => setHover(null)}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"><path className="gridline" d="M0 0H100M0 50H100" /><path className="line" d={path} /></svg>
      {hover && <div className="cross" style={{ left: `${x(hover.at)}%` }}><i style={{ top: `${100 - pick(hover)}%` }} /></div>}
      {hover && <div className="plottip" style={{ left: `${Math.min(88, Math.max(12, x(hover.at)))}%` }}>{new Date(hover.at).toLocaleTimeString('zh-TW', { hour12: false })}　{Math.round(pick(hover))}%</div>}
    </div>
    <small className="plotaxis"><span>5 分鐘前</span><span>刻度 0–100%</span><span>現在</span></small>
  </div>
}

export function HomeResources() {
  const r = useResources()
  if (!r || r.cpu === null) return <section data-test="home-resources"><h2>本機資源</h2><small>讀取中…</small></section>
  const low = r.disk && r.disk.free < 5 * 1024 ** 3
  return <section data-test="home-resources">
    <h2>本機資源</h2>
    <div className="res">
      <Plot title="CPU" points={r.history} pick={(p) => p.cpu} now={r.at} value={`${Math.round(r.cpu)}%`} />
      <Plot title="記憶體" points={r.history} pick={(p) => p.mem} now={r.at} value={`${gb(r.memUsed)} / ${gb(r.memTotal)} GB（${Math.round(memPercent(r))}%）`} />
    </div>
    <div className="facts">
      <span>CPU {r.cores} 核心（邏輯）</span><span>記憶體總量 {gb(r.memTotal)} GB</span>
      {r.disk && <span className={low ? 'warm' : ''} data-test="disk">{low ? '⚠ ' : ''}工作根目錄磁碟剩餘 {gb(r.disk.free)} GB{low ? '，空間不足' : ''}</span>}
      {r.battery?.onBattery && <span data-test="battery">使用電池中{r.battery.percent === null ? '' : `，電量 ${r.battery.percent}%`}</span>}
      {r.self && <span data-test="self-res">PawDeck 本身（含阿財、看門狗）：{slotText(r.self)}</span>}
    </div>
  </section>
}

/** 再開下去會不會跑不動：依目前實測資料估算，只提醒不阻擋 */
export function CapacityHint({ explain }: { explain?: boolean }) {
  const r = useResources(), snap = useContext(SnapContext)
  if (!r || r.cpu === null || !snap) return null
  const all = snap.tabs.flatMap((t) => t.slots.flatMap((s) => (s.agent && snap.runtime[s.id]?.alive && r.slots[s.id] ? [{ name: `${t.name}／${s.agent.note || baseName(s.agent.cwd)}`, u: r.slots[s.id], agent: !!s.agent.command && snap.runtime[s.id].status !== 'ended' }] : [])))
  const c = capacity(r, all.filter((x) => x.agent).map((x) => x.u.mem))
  const top = [...all].sort((a, b) => weight(b.u, r.memTotal) - weight(a.u, r.memTotal)).slice(0, 3)
  return <div className="capacity" data-test="capacity">
    {c.reasons.length > 0 && <div className="warnbox" data-test="capacity-warn"><b>⚠ 再開可能會變慢或跑不動</b>：{c.reasons.join('；')}。仍可以繼續。
      {top.length > 0 && <ul>{top.map((x) => <li key={x.name}>{x.name}：{slotText(x.u)}</li>)}</ul>}
    </div>}
    <small>{c.measured ? `依目前用量估計，大約還能再開 ${c.more} 格（每格約 ${size(c.per)}）。` : `估計大約還能再開 ${c.more} 格（目前沒有 agent 在跑，以預設值每格 ${size(c.per)} 計算）。`}</small>
    {explain && <><br /><small>agent 的思考在雲端進行，本機的負擔主要來自每個 agent 的程式本身，以及它在這台電腦上執行的編譯、測試、瀏覽器等工作。所以格數不等於負擔，要看每格實際在做什麼。</small></>}
  </div>
}
