/** 阿財的行動邏輯：純計算、不碰 DOM，座標是腳底中央。所有位置都會夾在可視範圍內。 */
import type { PetTemplate } from '../../../shared/petTemplate'

export interface Rect { left: number; top: number; right: number; bottom: number }
export interface Surface { x1: number; x2: number; y: number }
export interface World {
  width: number; height: number
  /** 阿財顯示的寬高 */
  w: number; h: number
  surfaces: Surface[]
  /** 正在操作的文字區，不可進入 */
  avoid: Rect[]
  /** 其他文字區：可經過但要變淡 */
  text: Rect[]
}
export type Energy = 'quiet' | 'normal' | 'lively'
export interface Goal {
  /** 相同 key 視為同一件事，不重複起跑 */
  key: string
  x: number; y: number
  action: string
  bubble?: string
  /** 毫秒；0＝直到解除 */
  hold: number
}
interface Point { x: number; y: number }

export const clamp = (v: number, a: number, b: number): number => (b < a ? (a + b) / 2 : Math.min(b, Math.max(a, v)))
const ACTS: Record<string, number> = { sit: 6000, lie: 9000, wag: 1800, tilt: 2200, stretch: 1800, scratch: 1700, yawn: 1700, bark: 1240, stand: 1500 }

export class Brain {
  x = 0; y = 0; dir: 1 | -1 = 1
  action = 'sit'
  bubble = ''
  dragging = false
  hover = false
  /** 專心模式或減少動態：不走動 */
  still = false
  energy: Energy = 'normal'
  private path: Point[] = []
  private speed = 60
  private left = 2000
  private goal: Goal | null = null
  private goalLeft = 0
  private arrived = false
  private since = 0
  private play: { ball: Point; stage: 'out' | 'back'; from: Point } | null = null
  sleeping = false
  sound = '汪！'
  private template: PetTemplate | null = null
  private pace = 1
  /** 瞬間移動時由畫面做淡出淡入 */
  poofs = 0

  constructor(public world: World, private rnd: () => number = Math.random) {
    this.x = world.width - world.w
    this.y = world.height
    this.fix()
    if (!this.clear(this.x, this.y)) this.teleport(this.corner())
  }

  /** 自訂造型：速度、叫聲與招牌動作改用模板 */
  useTemplate(t: PetTemplate): void { this.template = t; this.sound = t.sound; this.pace = t.params.speed }
  /** 內建動作名稱 → 自訂造型實際要做的動作 */
  private translate(a: string): string {
    const r = this.template?.reactions
    return !r ? a : a === 'wag' || a === 'happy' || a === 'paw' ? `move:${r.done}` : a === 'bark' || a === 'tilt' ? `move:${r.waiting}` : a
  }

  get ball(): Point | null { return this.play?.stage === 'out' ? this.play.ball : null }
  get moving(): boolean { return this.path.length > 0 }
  get goalKey(): string { return this.goal?.key ?? '' }

  setWorld(w: World): void {
    this.world = w
    this.fix()
    this.path = this.path.map((p) => this.bound(p))
    if (this.play) this.play.ball = this.bound(this.play.ball)
    if (this.dragging) return
    const ahead = [{ x: this.x, y: this.y }, ...this.path]
    if (!this.clear(this.x, this.y)) this.go(this.nearestFree(this.x, this.y), 230)
    else if (ahead.some((p, i) => i > 0 && !this.segClear(ahead[i - 1], p))) this.go(ahead[ahead.length - 1], this.speed)
  }

  bound(p: Point): Point {
    const { width, height, w, h } = this.world
    return { x: clamp(p.x, w / 2, width - w / 2), y: clamp(p.y, h, height) }
  }
  private fix(): void { Object.assign(this, this.bound(this)) }

  private hits(x: number, y: number, r: Rect): boolean {
    const { w, h } = this.world
    return x + w / 2 > r.left + 1 && x - w / 2 < r.right - 1 && y > r.top + 1 && y - h < r.bottom - 1
  }
  clear(x: number, y: number): boolean { return !this.world.avoid.some((r) => this.hits(x, y, r)) }
  get overText(): boolean { return this.world.text.some((r) => this.hits(this.x, this.y, r)) }

  private segClear(a: Point, b: Point): boolean {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 12))
    for (let i = 0; i <= n; i++) if (!this.clear(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n)) return false
    return true
  }

  /** 所有可站立的點（每條邊取數個位置），已排除操作中的區域 */
  private spots(): Point[] {
    const out: Point[] = []
    const { w } = this.world
    for (const s of this.world.surfaces) {
      const a = s.x1 + w / 2, b = s.x2 - w / 2
      if (b < a) continue
      const n = Math.max(1, Math.ceil((b - a) / (w * .6)))
      for (let i = 0; i <= n; i++) {
        const p = this.bound({ x: a + ((b - a) * i) / n, y: s.y })
        if (this.clear(p.x, p.y)) out.push(p)
      }
    }
    return out
  }
  nearestFree(x: number, y: number): Point {
    const p = this.bound({ x, y })
    if (this.clear(p.x, p.y)) return p
    let best = p, d = Infinity
    for (const s of this.spots()) { const k = Math.hypot(s.x - x, s.y - y); if (k < d) { d = k; best = s } }
    return best
  }
  corner(): Point { return this.nearestFree(this.world.width, this.world.height) }

  teleport(p: Point): void { this.x = p.x; this.y = p.y; this.path = []; this.poofs++ }

  /** 找一條不穿過操作區的路：先橫走、再上下、再橫走；都不行才瞬間移動 */
  go(to: Point, speed: number): void {
    const t = this.nearestFree(to.x, to.y)
    this.speed = speed
    const from = { x: this.x, y: this.y }
    if (Math.hypot(t.x - from.x, t.y - from.y) < 2) { this.path = []; return }
    const { width, w, avoid } = this.world
    const xs = [t.x, from.x, w / 2, width - w / 2, ...avoid.flatMap((r) => [r.left - w / 2, r.right + w / 2])]
    let best: Point[] | null = null, len = Infinity
    for (const x of xs) {
      const a = this.bound({ x, y: from.y }), b = this.bound({ x, y: t.y })
      const l = Math.abs(a.x - from.x) + Math.abs(b.y - a.y) + Math.abs(t.x - b.x)
      if (l < len && this.segClear(from, a) && this.segClear(a, b) && this.segClear(b, t)) { len = l; best = [a, b, t] }
    }
    if (best) this.path = best.filter((p, i) => Math.hypot(p.x - (i ? best![i - 1].x : from.x), p.y - (i ? best![i - 1].y : from.y)) > .5)
    else this.teleport(t)
  }

  setGoal(g: Goal | null): void {
    if (g && this.goal?.key === g.key) {
      const moved = Math.hypot(g.x - this.goal.x, g.y - this.goal.y) > 4
      this.goal = g
      if (moved && !this.still && !this.dragging) { this.go(g, 230); this.arrived = !this.moving }
      return
    }
    if (!g) {
      if (!this.goal) return
      this.goal = null
      this.bubble = ''
      this.path = []
      this.set('sit', 2500)
      return
    }
    this.goal = g
    this.goalLeft = g.hold
    this.since = 0
    this.play = null
    this.sleeping = false
    this.arrived = this.still
    this.bubble = this.still ? g.bubble ?? '' : ''
    if (!this.still && !this.dragging) { this.go(g, 230); this.arrived = !this.moving }
  }

  private set(a: string, ms: number): void { this.action = a; this.left = ms }

  /** 游標在操作中的區域靠近時讓開 */
  avoidPointer(x: number, y: number): void {
    if (this.dragging || this.still || this.moving || this.hover || this.goal) return
    const cy = this.y - this.world.h / 2
    if (Math.hypot(x - this.x, y - cy) > this.world.w * 1.1) return
    const far = this.spots().filter((p) => Math.hypot(p.x - x, p.y - this.world.h / 2 - y) > this.world.w * 2.2)
    far.sort((a, b) => Math.hypot(a.x - this.x, a.y - this.y) - Math.hypot(b.x - this.x, b.y - this.y))
    if (far[0]) { this.sleeping = false; this.go(far[0], 200) }
  }

  drag(x: number, y: number): void { this.dragging = true; this.play = null; this.sleeping = false; this.path = []; this.action = 'hang'; Object.assign(this, this.bound({ x, y })) }
  drop(): void {
    this.dragging = false
    this.set('land', 420)
    if (!this.clear(this.x, this.y)) this.go(this.nearestFree(this.x, this.y), 230)
    else if (this.goal) this.left = 1500
  }
  do(action: string, ms: number, bubble = ''): void { this.sleeping = false; this.path = []; this.bubble = bubble; this.set(this.translate(action), ms) }
  nest(): void { this.play = null; this.sleeping = true; this.go(this.corner(), 120) }
  throwBall(): void {
    const near = this.spots().filter((p) => Math.abs(p.y - this.y) < 2 && Math.abs(p.x - this.x) > this.world.w)
    const all = near.length ? near : this.spots()
    if (!all.length || this.still) return
    this.sleeping = false
    this.play = { ball: all[Math.floor(this.rnd() * all.length)], stage: 'out', from: { x: this.x, y: this.y } }
    this.go(this.play.ball, 240)
  }

  step(ms: number): void {
    if (this.dragging) return
    if (this.path.length) {
      let d = (this.speed * this.pace * ms) / 1000
      while (d > 0 && this.path.length) {
        const p = this.path[0], dx = p.x - this.x, dy = p.y - this.y, l = Math.hypot(dx, dy)
        if (Math.abs(dx) > .5) this.dir = dx > 0 ? 1 : -1
        if (l <= d) { this.x = p.x; this.y = p.y; this.path.shift(); d -= l } else { this.x += (dx / l) * d; this.y += (dy / l) * d; d = 0 }
      }
      this.fix()
      this.action = this.speed > 100 ? 'trot' : 'walk'
      if (this.path.length) return
      this.left = 0
      if (this.goal) this.arrived = true
    }
    if (this.goal && !this.arrived && this.left <= 0) { this.go(this.goal, 230); this.arrived = !this.moving; return }
    if (this.goal && this.arrived) {
      this.since += ms
      // 守著等授權的格子：叫兩聲、坐一下，再叫
      this.action = this.goal.action === 'bark' && this.since % 6000 > 1240 ? 'sit' : this.translate(this.goal.action)
      this.bubble = this.goal.bubble ?? ''
      if (this.goal.hold) {
        this.goalLeft -= ms
        if (this.goalLeft <= 0) { this.goal = null; this.bubble = ''; this.set('sit', 3000) }
      }
      return
    }
    if (this.play) {
      if (this.play.stage === 'out') { this.play.stage = 'back'; this.go(this.play.from, 200); if (this.moving) return }
      this.play = null
      this.do('wag', 2000, this.sound)
      return
    }
    if (this.sleeping) { this.action = 'sleep'; this.bubble = ''; return }
    if (this.hover) { this.action = 'look'; return }
    this.left -= ms
    if (this.left > 0) return
    this.bubble = ''
    if (this.still) { this.set('sit', 60000); return }
    const walkChance = { quiet: .12, normal: .35, lively: .6 }[this.energy]
    const rest = { quiet: 3, normal: 1.4, lively: .7 }[this.energy]
    if (this.rnd() < walkChance) {
      const spots = this.spots()
      const same = spots.filter((p) => Math.abs(p.y - this.y) < 2)
      const pool = same.length > 1 && this.rnd() < .75 ? same : spots
      if (pool.length) { this.go(pool[Math.floor(this.rnd() * pool.length)], this.rnd() < .25 ? 130 : 55); if (this.moving) return }
    }
    if (this.template) {
      // 閒置時多半休息，偶爾來個招牌動作
      const m = this.template.moves, act = this.rnd() < .25 + .35 * this.template.params.liveliness
      const i = this.rnd() < .5 ? this.template.reactions.idle : Math.floor(this.rnd() * m.length)
      this.set(act ? `move:${i}` : 'sit', act ? 2000 : 6000 * rest * (.7 + this.rnd()))
      if (act) this.bubble = m[i].line
      return
    }
    const names = ['sit', 'sit', 'sit', 'lie', 'lie', 'wag', 'tilt', 'stretch', 'scratch', 'yawn', 'bark']
    const a = names[Math.floor(this.rnd() * names.length)]
    this.set(a, ['sit', 'lie'].includes(a) ? ACTS[a] * rest * (.7 + this.rnd()) : ACTS[a])
    if (a === 'bark') this.bubble = this.sound
  }
}
