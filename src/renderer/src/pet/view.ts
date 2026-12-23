import type { PetSettings } from '../../../shared/types'
import type { PetDraft } from '../../../shared/petTemplate'
import { CustomBody } from './custom'
import { safeSvg } from './svg'
import { Brain, clamp, type Goal, type World } from './brain'

type Pose = Partial<Record<'r' | 'x' | 'y' | 'sx' | 'sy' | 'o', number>>
interface Action { ms: number; pose?: Record<string, Pose>; tracks?: Record<string, [number, Pose][]>; frames?: string[] }
export interface PetPack { def: { name: string; svg?: string; viewBox: [number, number]; pivots: Record<string, [number, number]>; actions: Record<string, Action> }; svg: string; images: Record<string, string>; custom?: PetDraft }

const KEYS = ['r', 'x', 'y', 'sx', 'sy', 'o'] as const
const REST = { r: 0, x: 0, y: 0, sx: 1, sy: 1, o: 1 }
type Full = typeof REST
export const HEIGHT = { small: 56, medium: 78, large: 100 }

/** 把 Brain 的結果畫出來。沒有東西在動時不排任何 requestAnimationFrame。 */
export class PetView {
  readonly brain: Brain
  frames = 0
  private body = document.createElement('div')
  private bubble = document.createElement('div')
  private ball = document.createElement('div')
  private count = document.createElement('b')
  private flip = document.createElement('div')
  private img = document.createElement('img')
  private parts = new Map<string, { el: SVGGElement; cur: Full; pivot: [number, number] }>()
  private raf = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private last = 0
  private clock = 0
  private shown = ''
  private poofs = 0
  private visible = true
  private frozen = ''
  private custom: CustomBody | null = null
  private audio: AudioContext | null = null
  private off: (() => void)[] = []
  private world: World

  constructor(private layer: HTMLElement, private pack: PetPack, private settings: PetSettings, private getWorld: (w: number, h: number) => World,
    private ui: { open: () => void; menu: (x: number, y: number) => void }) {
    this.body.className = 'pet'
    this.body.title = pack.def.name
    this.bubble.className = 'petbubble'
    this.ball.className = 'petball'
    this.flip.className = 'petflip'
    if (pack.custom) this.flip.append((this.custom = new CustomBody(pack.custom, layer)).el)
    const svg = pack.svg && !pack.custom ? safeSvg(pack.svg) : null
    if (svg) {
      this.flip.append(svg)
      for (const [id, pivot] of Object.entries(pack.def.pivots ?? {})) {
        const el = svg.querySelector<SVGGElement>(`[id="${CSS.escape(id)}"]`)
        if (el) this.parts.set(id, { el, cur: { ...REST }, pivot })
      }
    }
    if (!pack.custom) this.flip.append(this.img)
    this.count.className = 'petbadge'
    this.count.style.display = 'none'
    this.body.append(this.flip, this.count)
    layer.append(this.ball, this.body, this.bubble)
    this.world = getWorld(...this.size())
    this.brain = new Brain(this.world)
    if (pack.custom) this.brain.useTemplate(pack.custom.pet.template)
    this.apply(settings)
    this.pointer()
    this.wake()
  }

  private size(): [number, number] {
    const h = HEIGHT[this.settings.size]
    const [vw, vh] = this.pack.custom ? [1, 1] : this.pack.def.viewBox
    return [Math.round((h * vw) / vh), h]
  }

  apply(s: PetSettings): void {
    this.settings = s
    const [w, h] = this.size()
    this.body.style.width = `${w}px`
    this.body.style.height = `${h}px`
    this.brain.energy = s.energy
    this.refresh()
  }
  badge(n: number): void { this.count.textContent = n > 99 ? '99+' : String(n); this.count.style.display = n ? '' : 'none' }
  still(on: boolean, instant: boolean): void {
    if (this.brain.still === on) return
    this.brain.still = on
    if (on && instant) this.brain.teleport(this.brain.corner())
    else if (on) this.brain.go(this.brain.corner(), 200)
    this.wake()
  }
  refresh(): void {
    this.world = this.getWorld(...this.size())
    this.brain.setWorld(this.world)
    this.wake()
  }
  goal(g: Goal | null): void {
    const before = this.brain.bubble
    this.brain.setGoal(g)
    if (g && g.bubble && !before && g.action === 'bark') this.bark()
    this.wake()
  }
  setVisible(v: boolean): void {
    this.visible = v
    if (v) this.wake()
    else { cancelAnimationFrame(this.raf); clearTimeout(this.timer); this.raf = 0; this.timer = undefined }
  }
  get looping(): boolean { return this.raf !== 0 || this.timer !== undefined }
  /** 測試與截圖用：固定顯示某個動作 */
  freeze(action: string, t = .3): void {
    this.frozen = action
    this.setVisible(false)
    this.clock = this.custom ? 700 : t * (this.pack.def.actions[action]?.ms || 1)
    this.brain.action = action
    this.shown = action
    if (this.custom) { for (let i = 0; i < 8; i++) this.custom.draw(action, this.clock, 40, this.world.h) } else this.pose(1)
    this.place()
  }

  wake(): void {
    if (this.frozen || !this.visible || this.raf) return
    clearTimeout(this.timer)
    this.timer = undefined
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (now: number): void => {
    this.raf = 0
    const b = this.brain
    const ms = Math.min(1000, now - this.last)
    // 約每秒 30 格就夠順，省一半繪製
    if (ms < 30 && b.moving) { this.raf = requestAnimationFrame(this.tick); return }
    this.last = now
    this.frames++
    b.step(ms)
    this.clock += ms
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (b.action !== this.shown) { this.shown = b.action; this.clock = 0; if (!reduced) this.custom?.burst(b.action, b.x, b.y, this.world.h, b.dir) }
    const settled = this.custom ? (this.custom.draw(b.action, this.clock, reduced ? 0 : ms, this.world.h), true) : this.pose(reduced ? 1 : 1 - Math.exp(-ms / 70))
    this.place()
    const a = this.pack.def.actions[b.action]
    // 自訂造型只有移動、招牌動作與被互動時逐格畫；坐著時每 0.4 秒更新一次
    const animated = !reduced && (this.custom ? /^(move|hang|land|look|sniff)/.test(b.action) : !!(a?.tracks || a?.frames))
    // 睡覺：每秒 2 格的慢呼吸；靜止姿勢：不重畫，只等下一次決定
    if (b.dragging || b.moving || !settled || (animated && b.action !== 'sleep')) this.raf = requestAnimationFrame(this.tick)
    else this.timer = setTimeout(() => { this.timer = undefined; this.last = performance.now() - (b.action === 'sleep' ? 500 : 400); this.tick(performance.now()) }, b.action === 'sleep' ? 500 : 400)
  }

  /** 逐步靠近目標姿勢，動作切換自然過渡。回傳是否已到位 */
  private pose(k: number): boolean {
    const a = this.pack.def.actions[this.brain.action] ?? this.pack.def.actions.sit
    if (a?.frames?.length) {
      const src = this.pack.images[a.frames[a.ms ? Math.floor((this.clock / a.ms) * a.frames.length) % a.frames.length : 0]]
      if (src && this.img.src !== src) this.img.src = src
      this.flip.dataset.mode = 'img'
      return true
    }
    this.flip.dataset.mode = 'svg'
    const t = a?.ms ? (this.clock / a.ms) % 1 : 0
    let settled = true
    for (const [id, p] of this.parts) {
      const target: Full = { ...REST, ...a?.pose?.[id] }
      const track = a?.tracks?.[id]
      if (track) {
        let i = 0
        while (i < track.length - 2 && track[i + 1][0] <= t) i++
        const [t0, v0] = track[i], [t1, v1] = track[i + 1] ?? track[i]
        const f = t1 > t0 ? clamp((t - t0) / (t1 - t0), 0, 1) : 0, e = (1 - Math.cos(f * Math.PI)) / 2
        for (const key of KEYS) { const x = v0[key] ?? target[key], y = v1[key] ?? target[key]; target[key] = x + (y - x) * e }
      }
      for (const key of KEYS) {
        const d = target[key] - p.cur[key]
        if (Math.abs(d) < (key[0] === 's' || key === 'o' ? .004 : .15)) p.cur[key] = target[key]
        else { p.cur[key] += d * k; if (k < 1) settled = false }
      }
      const c = p.cur, [px, py] = p.pivot
      p.el.setAttribute('transform', `translate(${(px + c.x).toFixed(2)} ${(py + c.y).toFixed(2)}) rotate(${c.r.toFixed(2)}) scale(${c.sx.toFixed(3)} ${c.sy.toFixed(3)}) translate(${-px} ${-py})`)
      p.el.setAttribute('opacity', c.o > .5 ? '1' : '0')
    }
    const whole = a?.tracks?.whole
    this.flip.style.scale = whole ? `1 ${(1 - .18 * Math.max(0, Math.sin(t * Math.PI * 2))).toFixed(3)}` : ''
    return settled
  }

  private place(): void {
    const b = this.brain, { w, h } = this.world
    this.body.style.transform = `translate(${(b.x - w / 2).toFixed(1)}px, ${(b.y - h).toFixed(1)}px)`
    this.flip.style.transform = b.dir === 1 ? '' : 'scaleX(-1)'
    this.body.style.opacity = b.overText && !b.dragging && !b.hover ? '.45' : '1'
    if (b.poofs !== this.poofs) { this.poofs = b.poofs; this.body.getAnimations().forEach((x) => x.cancel()); this.body.animate([{ opacity: 0 }, { opacity: 1 }], 220) }
    const text = b.action === 'sleep' && !b.bubble ? 'Zzz' : this.settings.bubbles || b.bubble === b.sound ? b.bubble : ''
    if (this.bubble.textContent !== text) {
      if (text && text === b.sound) this.bark()
      this.bubble.textContent = text
    }
    this.bubble.style.display = text ? '' : 'none'
    if (text) {
      const bw = this.bubble.offsetWidth, bh = this.bubble.offsetHeight
      const above = b.y - h - bh - 4
      // 上方放不下就放旁邊；一律夾在視窗內
      const side = above < 2
      const x = side ? (b.x + w / 2 + bw + 6 < this.world.width ? b.x + w / 2 + 4 : b.x - w / 2 - bw - 4) : b.x - bw / 2
      this.bubble.style.transform = `translate(${clamp(x, 2, this.world.width - bw - 2)}px, ${clamp(side ? b.y - h * .7 : above, 2, this.world.height - bh - 2)}px)`
    }
    this.ball.style.display = b.ball ? '' : 'none'
    if (b.ball) this.ball.style.transform = `translate(${b.ball.x - 7}px, ${b.ball.y - 14}px)`
  }

  private pointer(): void {
    const on = <K extends keyof HTMLElementEventMap>(t: EventTarget, k: K | string, f: (e: never) => void, o?: AddEventListenerOptions): void => {
      t.addEventListener(k, f as EventListener, o)
      this.off.push(() => t.removeEventListener(k, f as EventListener, o))
    }
    // 不讓點擊改變鍵盤焦點
    on(this.body, 'mousedown', (e: MouseEvent) => e.preventDefault())
    let start: { x: number; y: number; dx: number; dy: number; moved: boolean } | null = null
    on(this.body, 'pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return
      start = { x: e.clientX, y: e.clientY, dx: this.brain.x - e.clientX, dy: this.brain.y - e.clientY, moved: false }
      this.body.setPointerCapture(e.pointerId)
    })
    on(this.body, 'pointermove', (e: PointerEvent) => {
      if (!start) return
      if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= 5) return
      start.moved = true
      this.brain.drag(e.clientX + start.dx, e.clientY + start.dy)
      this.wake()
    })
    on(this.body, 'pointerup', () => {
      if (!start) return
      const moved = start.moved
      start = null
      if (moved) this.brain.drop()
      else this.ui.open()
      this.wake()
    })
    on(this.body, 'pointercancel', () => { if (start?.moved) this.brain.drop(); start = null; this.wake() })
    on(this.body, 'pointerenter', () => { this.brain.hover = true; this.wake() })
    on(this.body, 'pointerleave', () => { this.brain.hover = false; this.wake() })
    on(this.body, 'contextmenu', (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); this.ui.menu(e.clientX, e.clientY) })
    let next = 0
    on(window, 'pointermove', (e: PointerEvent) => {
      if (this.brain.hover) this.brain.dir = e.clientX >= this.brain.x ? 1 : -1
      if (e.timeStamp < next || !this.visible) return
      next = e.timeStamp + 150
      if (this.world.avoid.some((r) => e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom)) {
        this.brain.avoidPointer(e.clientX, e.clientY)
        if (this.brain.moving) this.wake()
      }
    }, { passive: true })
  }

  private bark(): void {
    if (!this.settings.sound || !this.visible) return
    this.audio ??= new AudioContext()
    const t = this.audio.currentTime
    for (const at of [0, .17]) {
      const o = this.audio.createOscillator(), g = this.audio.createGain()
      o.type = 'sawtooth'
      o.frequency.setValueAtTime(620, t + at)
      o.frequency.exponentialRampToValueAtTime(240, t + at + .1)
      g.gain.setValueAtTime(.05, t + at)
      g.gain.exponentialRampToValueAtTime(.001, t + at + .12)
      o.connect(g).connect(this.audio.destination)
      o.start(t + at)
      o.stop(t + at + .13)
    }
  }

  dispose(): void {
    this.setVisible(false)
    this.off.forEach((f) => f())
    this.brain.setGoal(null)
    void this.audio?.close()
    this.layer.replaceChildren()
  }
}
