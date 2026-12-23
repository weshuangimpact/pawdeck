import { useEffect, useRef, useState } from 'react'
import { baseName } from '../../../shared/layout'
import type { Snapshot } from '../../../shared/types'
import type { Goal, Rect, World } from './brain'
import { PetView, type PetPack } from './view'

const box = (el: Element | null | undefined): Rect | null => {
  const r = el?.getBoundingClientRect()
  return r && r.width && r.height ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null
}
const q = (s: string): Element | null => document.querySelector(s)
const SLEEP_AFTER = 120_000

/** 由目前畫面算出可走的邊線與文字區 */
function measure(w: number, h: number): World {
  const width = innerWidth, height = innerHeight
  const slots = [...document.querySelectorAll('.slot')].map(box).filter((r): r is Rect => !!r)
  const terms = [...document.querySelectorAll('.term')].map((el) => ({ r: box(el), focused: el.contains(document.activeElement) })).filter((t): t is { r: Rect; focused: boolean } => !!t.r)
  const tabs = box(q('.tabs'))
  const top = Math.min(...slots.map((s) => s.top), ...terms.map((t) => t.r.top), height)
  const firstTerm = Math.min(...terms.map((t) => t.r.top), height)
  const surfaces = [
    { x1: 0, x2: width, y: height },
    { x1: 0, x2: width, y: Math.max(h, (tabs?.bottom ?? 0) + h) },
    // 第一列標題列的下緣：不會碰到任何文字區
    { x1: 0, x2: width, y: Math.max(h, firstTerm) },
    ...slots.filter((s) => s.top > top + 4).map((s) => ({ x1: s.left, x2: s.right, y: s.top + 28 }))
  ]
  return { width, height, w, h, surfaces, avoid: terms.filter((t) => t.focused).map((t) => t.r), text: terms.filter((t) => !t.focused).map((t) => t.r) }
}

export function Pet({ snap, view: page, askOpen, visible, onAsk }: { snap: Snapshot; view: string; askOpen: boolean; visible: boolean; onAsk: () => void }) {
  const layer = useRef<HTMLDivElement>(null)
  const view = useRef<PetView | null>(null)
  const [pack, setPack] = useState<PetPack | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [calm, setCalm] = useState(false)
  const [tick, setTick] = useState(0)
  const askRef = useRef(onAsk)
  askRef.current = onAsk
  const seen = useRef<{ status: Map<string, string>; errors: Set<string>; helper: string; busyAt: number }>({ status: new Map(), errors: new Set(snap.alert ? [snap.alert.id] : []), helper: '', busyAt: Date.now() })
  const events = useRef<{ key: string; make: () => Goal }[]>([])
  const playing = useRef('')
  const napped = useRef(false)
  const s = snap.settings.pet

  useEffect(() => { void window.deck.loadPet().then(setPack) }, [s.current])
  useEffect(() => { view.current?.badge(snap.unread) }, [snap.unread, pack, s.show])
  useEffect(() => {
    if (!pack || !layer.current || !s.show) return
    const v = new PetView(layer.current, pack, s, measure, { open: () => askRef.current(), menu: (x, y) => setMenu({ x, y }) })
    view.current = v
    ;(window as unknown as { __pet?: PetView }).__pet = v
    const again = (): void => { v.refresh(); setTick((n) => n + 1) }
    let t: ReturnType<typeof setTimeout>
    const soon = (): void => { clearTimeout(t); t = setTimeout(again, 60) }
    const ro = new ResizeObserver(soon)
    ro.observe(document.body)
    const main = q('main')
    if (main) ro.observe(main)
    addEventListener('resize', again)
    document.addEventListener('focusin', soon)
    document.addEventListener('focusout', soon)
    const mq = matchMedia('(prefers-reduced-motion: reduce)')
    mq.addEventListener('change', soon)
    setTick((n) => n + 1)
    return () => {
      clearTimeout(t)
      ro.disconnect()
      removeEventListener('resize', again)
      document.removeEventListener('focusin', soon)
      document.removeEventListener('focusout', soon)
      mq.removeEventListener('change', soon)
      v.dispose()
      view.current = null
    }
  }, [pack, s.show])

  useEffect(() => { view.current?.apply(s) }, [s.size, s.energy, s.bubbles, s.sound])
  useEffect(() => { view.current?.setVisible(visible) }, [visible, pack, s.show])
  // 分頁、格數、面板改變後，等版面排好再重新量測
  const layout = `${page}|${snap.activeTab}|${snap.tabs.map((t) => `${t.id}:${t.cols}:${t.slots.map((x) => `${x.id}${snap.runtime[x.id]?.generation}`)}`).join()}|${askOpen}`
  useEffect(() => { const t = setTimeout(() => { view.current?.refresh(); setTick((n) => n + 1) }, 120); return () => clearTimeout(t) }, [layout])
  // 事件輪替與長時間閒置需要偶爾重新判斷；看不到時不計時
  useEffect(() => { if (!visible || !s.show) return; const t = setInterval(() => setTick((n) => n + 1), 5000); return () => clearInterval(t) }, [visible, s.show])

  useEffect(() => {
    const v = view.current
    if (!v) return
    const m = seen.current, now = Date.now(), b = v.brain
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    v.still(s.focus || calm || reduced, reduced)
    const { w, h, width, height } = b.world

    const beside = (tab: string, slot: string): { x: number; y: number } => {
      const r = tab === snap.activeTab ? box(q(`.slot[data-slot="${slot}"]`)) : null
      if (r) {
        const x = r.right - w * .75, y = Math.max(h, r.top + 28)
        // 上方格子正在打字時會擋到，改站在這一格的標題列下方
        return { x, y: b.clear(x, y) ? y : r.top + 28 + h }
      }
      const t = box(q(`[data-tab="${tab}"]`))
      return { x: t ? (t.left + t.right) / 2 : width / 2, y: (t?.bottom ?? 0) + h }
    }

    const guard: (() => Goal)[] = []
    let busy = false
    for (const t of snap.tabs) for (const x of t.slots) {
      const rt = snap.runtime[x.id]
      if (!rt || !x.agent) continue
      const name = x.agent.note || baseName(x.agent.cwd)
      const state = `${rt.generation}:${rt.status}:${rt.statusSince}`
      const old = m.status.get(x.id)
      m.status.set(x.id, state)
      if (rt.status === 'working' || rt.status === 'permission' || rt.status === 'silent') busy = true
      if (rt.status === 'permission' || (rt.status === 'waiting' && rt.waitKind === 'input')) {
        guard.push(() => ({ key: `guard:${x.id}`, ...beside(t.id, x.id), action: 'bark', bubble: `${name} 在等你`, hold: 0 }))
      }
      if (old !== undefined && old !== state && rt.status === 'waiting' && rt.waitKind === 'done') {
        const key = `done:${x.id}:${rt.statusSince}`
        events.current.push({ key, make: () => ({ key, ...beside(t.id, x.id), action: 'wag', bubble: `${name} 做完了`, hold: 7000 }) })
      }
    }
    const e = snap.alert
    if (e && !m.errors.has(e.id)) {
      m.errors.add(e.id)
      const at = { x: b.x, y: b.y }
      events.current.push({ key: e.id, make: () => ({ key: e.id, ...at, action: 'tilt', bubble: e.text.length > 40 ? `${e.text.slice(0, 40)}…` : e.text, hold: 8000 }) })
    }

    const helper = snap.helper.status
    const seat = { x: (box(q('.drawer'))?.left ?? width) - w * .6, y: height }
    if (askOpen && helper === 'waiting' && m.helper === 'working') {
      const key = `answer:${now}`
      events.current.unshift({ key, make: () => ({ key, ...seat, action: 'wag', hold: 4000 }) })
    }
    m.helper = helper

    // 一次性提醒依序播完；播完的判斷：Brain 已經放下那個目標
    const q0 = events.current
    if (q0.length && q0[0].key === playing.current && b.goalKey !== playing.current) q0.shift()
    if (q0.length > 6) q0.splice(1, q0.length - 6)
    const next = q0[0]?.make()
      ?? (guard.length ? guard[Math.floor(now / 10000) % guard.length]() : null)
      ?? (askOpen ? { key: `ask:${helper === 'working'}`, ...seat, action: helper === 'working' ? 'sniff' : 'sit', hold: 0 } : null)
    playing.current = next?.key ?? ''
    if (next || busy) m.busyAt = now
    v.goal(next)
    if (!next && now - m.busyAt > SLEEP_AFTER && !b.sleeping && !b.hover && !b.still) { b.nest(); v.wake() }
    if (busy && b.sleeping && !napped.current) { b.sleeping = false; v.wake() }
  }, [snap, tick, askOpen, calm, s.focus, s.show, pack])

  const pick = (f: (v: PetView) => void): void => { setMenu(null); napped.current = false; if (view.current) { f(view.current); view.current.wake() } }
  return (
    <>
      <div className="petlayer" ref={layer} />
      {menu && <div className="menuwrap" onMouseDown={(e) => e.preventDefault()} onClick={() => setMenu(null)} onContextMenu={(e) => { e.preventDefault(); setMenu(null) }}>
        <div className="menu" style={{ left: Math.min(menu.x, innerWidth - 170), top: Math.min(menu.y, innerHeight - 170) }}>
          <button onClick={() => pick((v) => v.brain.do('happy', 2600, '♥'))}>摸頭</button>
          <button onClick={() => pick((v) => v.brain.do('paw', 2600))}>握手</button>
          <button onClick={() => pick((v) => v.brain.throwBall())}>丟球</button>
          <button onClick={() => pick((v) => { napped.current = true; v.brain.nest() })}>回窩睡覺</button>
          <button onClick={() => pick(() => setCalm(!calm))}>{calm ? '可以活動了' : '今天安靜一點'}</button>
        </div>
      </div>}
    </>
  )
}
