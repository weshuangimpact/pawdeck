import type { Archetype, Effect, PetDraft, PetTemplate } from '../../../shared/petTemplate'
import { safeSvg } from './svg'

const S = (body: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><g fill="#8fb7d6" stroke="#dcebf5" stroke-width="3" stroke-linejoin="round">${body}</g></svg>`
const EYE = '<circle cx="146" cy="78" r="7" fill="#1c2530" stroke="none"/>'
/** 沒有照片、也沒有可用的圖時的內建剪影 */
export const SILHOUETTES: Record<Archetype, string> = {
  quadruped: S(`<path d="M30 110Q30 78 70 80H120Q124 50 150 50Q180 52 180 82Q180 104 156 108V198H132V140H72V198H46V140Q30 134 30 110Z"/>${EYE}`),
  biped: S(`<rect x="62" y="84" width="76" height="72" rx="20"/><circle cx="108" cy="52" r="38"/><path d="M74 154h22v44H70zM106 154h22l4 44h-26z"/><circle cx="122" cy="50" r="7" fill="#1c2530" stroke="none"/>`),
  hopper: S(`<path d="M92 56L84 6Q100 2 108 50L118 8Q134 8 126 56Q160 66 152 96Q148 112 130 114Q142 150 136 176H164V198H56Q30 190 40 150Q52 110 90 104Q82 74 92 56Z"/><circle cx="134" cy="82" r="6" fill="#1c2530" stroke="none"/>`),
  crawler: S(`<circle cx="36" cy="168" r="28"/><circle cx="74" cy="162" r="32"/><circle cx="114" cy="162" r="34"/><circle cx="156" cy="152" r="40"/><circle cx="170" cy="142" r="7" fill="#1c2530" stroke="none"/>`),
  flyer: S(`<path d="M96 90Q60 10 14 44Q30 100 90 118Z"/><ellipse cx="112" cy="126" rx="56" ry="40"/><circle cx="156" cy="94" r="28"/><path d="M182 92L199 102L181 108Z"/><circle cx="164" cy="88" r="6" fill="#1c2530" stroke="none"/>`),
  swimmer: S(`<path d="M54 110L10 66V154Z"/><ellipse cx="116" cy="110" rx="74" ry="48"/><path d="M104 64Q120 26 146 40L136 68Z"/><circle cx="160" cy="98" r="8" fill="#1c2530" stroke="none"/>`),
  multileg: S(`<circle cx="100" cy="76" r="60"/><path d="M52 112Q20 150 34 196H54Q46 156 74 128ZM80 130Q66 164 76 198H96L98 132ZM102 132L106 198H126Q134 164 120 130ZM126 128Q154 156 146 196H166Q180 150 148 112Z"/><circle cx="82" cy="72" r="8" fill="#1c2530" stroke="none"/><circle cx="124" cy="72" r="8" fill="#1c2530" stroke="none"/>`),
  wheeled: S(`<rect x="18" y="80" width="164" height="72" rx="22"/><path d="M60 80L76 44H136L152 80Z"/><circle cx="56" cy="164" r="32"/><circle cx="144" cy="164" r="32"/><circle cx="56" cy="164" r="9" fill="#1c2530"/><circle cx="144" cy="164" r="9" fill="#1c2530"/>`),
  floater: S(`<path d="M46 150Q8 146 16 112Q22 88 48 90Q52 50 96 52Q132 50 142 84Q186 78 188 116Q186 150 150 150Z"/><circle cx="84" cy="106" r="7" fill="#1c2530" stroke="none"/><circle cx="122" cy="106" r="7" fill="#1c2530" stroke="none"/>`),
  amoeba: ''
}

export interface Motion { x: number; y: number; r: number; sx: number; sy: number }
const TAU = Math.PI * 2
const hop = (t: number): number => Math.abs(Math.sin(t * Math.PI))

/** 各原型的移動與休息動作。單位：x、y 為身體高度的比例（y 往上為負），r 為角度；t 為週期數 */
export function motion(t: PetTemplate, mode: 'move' | 'rest' | 'sleep' | 'hang', c: number): Motion {
  const { weight: w, sway: s, bounce: b, squash: q } = t.params
  const sin = Math.sin(c * TAU), m: Motion = { x: 0, y: 0, r: 0, sx: 1, sy: 1 }
  const squash = (k: number): void => { m.sy = 1 - k * (.06 + .16 * q); m.sx = 1 + k * (.04 + .12 * q) }
  if (mode === 'hang') return { ...m, r: sin * 9, sy: 1 + .05 * q, sx: 1 - .03 * q }
  if (mode === 'move') switch (t.archetype) {
    case 'quadruped': m.y = -hop(c * 2) * (.02 + .07 * b) * (1.2 - w); m.r = sin * (1.5 + 4 * s); squash((1 - hop(c * 2)) * (.25 + .5 * w)); break
    case 'biped': m.y = -hop(c * 2) * (.03 + .06 * b); m.r = sin * (4 + 9 * s); break
    case 'hopper': m.y = -hop(c) * (.12 + .1 * b); squash(Math.max(0, 1 - hop(c) * 3)); m.r = Math.cos(c * TAU) * 4; break
    case 'crawler': m.sx = 1 + sin * (.08 + .14 * q); m.sy = 1 - sin * (.05 + .1 * q); m.r = sin * 1.5; break
    case 'flyer': m.y = -.1 + Math.sin(c * TAU) * .06; m.sy = 1 + Math.sin(c * TAU * 4) * (.04 + .05 * q); m.r = -5 + sin * 4 * s; break
    case 'swimmer': m.y = -.08 + sin * .06; m.r = Math.cos(c * TAU) * (4 + 7 * s); m.sx = 1 + Math.sin(c * TAU * 2) * .04; break
    case 'multileg': m.y = -hop(c * 4) * .025; m.r = Math.sin(c * TAU * 2) * (1 + 3 * s); m.sx = 1 + Math.sin(c * TAU * 2) * .05 * q; break
    case 'wheeled': m.y = -hop(c * 5) * .012; m.r = -2 * (1 - w) + Math.sin(c * TAU * 5) * .5; break
    case 'floater': m.y = -.09 + sin * .06; m.r = sin * (2 + 5 * s); break
    case 'amoeba': m.sx = 1 + sin * .12; m.sy = 1 - sin * .1; break
  } else {
    const calm = mode === 'sleep' ? .5 : 1
    m.sy = 1 + sin * .015 * calm
    const { rest } = t.params
    if (rest === 'hover' && mode === 'rest') m.y = -.08 + sin * .04
    else if (rest === 'sway') m.r = sin * (1 + 3 * s) * calm
    else if (rest === 'lie' || mode === 'sleep') { m.sy *= .84; m.sx = 1.07 }
    else m.sy *= .95
  }
  return m
}

const COLOR: Partial<Record<Effect, string[]>> = { water: ['#6cc5ff', '#a9e0ff'], fire: ['#ff7a1a', '#ffd23e', '#ff4a2a'], smoke: ['#9aa3ad', '#c3c9d0'], zap: ['#ffe95c', '#fffbd0'], leaves: ['#6fbf4a', '#d79a35', '#a5cf52'], bubbles: ['#c9f0ff', '#e7d9ff'], quake: ['#b79a75', '#8d7657'] }

/** 整張圖當身體的造型。特效只用內建積木 */
export class CustomBody {
  readonly el = document.createElement('div')
  private inner = document.createElement('div')
  private blob: { path: SVGPathElement; clip: SVGPathElement; core: SVGElement; img: SVGElement | null } | null = null
  private cycle = 0

  constructor(private d: PetDraft, private layer: HTMLElement) {
    this.el.className = 'petcustom'
    this.inner.className = 'petimage'
    this.el.append(this.inner)
    const t = d.pet.template
    if (t.archetype === 'amoeba') this.buildAmoeba()
    else if (d.image) { const i = document.createElement('img'); i.src = d.image; i.draggable = false; this.inner.append(i) }
    else { const svg = safeSvg(d.pet.svg || SILHOUETTES[t.archetype]) ?? safeSvg(SILHOUETTES[t.archetype]); if (svg) this.inner.append(svg) }
  }

  private buildAmoeba(): void {
    const NS = 'http://www.w3.org/2000/svg'
    const mk = <K extends keyof SVGElementTagNameMap>(n: K, a: Record<string, string>): SVGElementTagNameMap[K] => { const e = document.createElementNS(NS, n); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); return e }
    const svg = mk('svg', { viewBox: '0 0 200 200' }), clip = mk('clipPath', { id: 'amoeba-clip' }), cp = mk('path', {})
    clip.append(cp)
    const path = mk('path', { fill: '#7fe3c4', 'fill-opacity': '.55', stroke: '#c9fff0', 'stroke-width': '4' })
    svg.append(clip, path)
    let img: SVGElement | null = null
    if (this.d.image) { const g = mk('g', { 'clip-path': 'url(#amoeba-clip)' }); img = mk('image', { href: this.d.image, x: '45', y: '55', width: '110', height: '110', opacity: '.9' }); g.append(img); svg.append(g) }
    const core = mk('g', {})
    core.append(mk('circle', { cx: '78', cy: '132', r: img ? '9' : '20', fill: '#2f8f78', 'fill-opacity': '.8' }), mk('circle', { cx: '73', cy: '127', r: img ? '3' : '7', fill: '#d8fff4', 'fill-opacity': '.8' }))
    svg.append(core)
    this.inner.append(svg)
    this.blob = { path, clip: cp, core, img }
    this.shape(0)
  }

  private shape(c: number): void {
    if (!this.blob) return
    const N = 10, pts: [number, number][] = []
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU, r = 72 + 11 * Math.sin(c * TAU + i * 1.9) + 7 * Math.sin(c * TAU * 2 + i * 3.1)
      pts.push([100 + Math.cos(a) * r * 1.12, Math.min(196, 118 + Math.sin(a) * r * .95)])
    }
    const mid = (a: [number, number], b: [number, number]): string => `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`
    let d = `M${mid(pts[N - 1], pts[0])}`
    for (let i = 0; i < N; i++) d += `Q${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)} ${mid(pts[i], pts[(i + 1) % N])}`
    this.blob.path.setAttribute('d', `${d}Z`)
    this.blob.clip.setAttribute('d', `${d}Z`)
    const x = Math.sin(c * TAU) * 6, y = Math.cos(c * TAU) * 4
    this.blob.core.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`)
    this.blob.img?.setAttribute('transform', `translate(${(-x).toFixed(1)} ${y.toFixed(1)})`)
  }

  /** mode 由 Brain 的動作決定；ms 為距上一格時間 */
  draw(action: string, clock: number, ms: number, h: number): void {
    const t = this.d.pet.template, p = t.params
    const mode = action === 'walk' || action === 'trot' || action === 'sniff' ? 'move' : action === 'sleep' ? 'sleep' : action === 'hang' ? 'hang' : 'rest'
    this.cycle += (ms / 1000) * (mode === 'move' ? (action === 'trot' ? 2 : 1.2) * p.speed * (1.3 - .5 * p.weight) : mode === 'hang' ? 1.2 : mode === 'sleep' ? .25 : .35 + .3 * p.liveliness)
    const m = motion(t, mode, this.cycle)
    const move = this.moveOf(action)
    if (move) {
      const k = Math.sin(Math.min(1, clock / 1800) * Math.PI)
      if (move.effects.includes('shake')) m.r += Math.sin(clock / 38) * 11 * k
      if (move.effects.includes('spin')) m.r += Math.min(1, clock / 1100) * 360
      if (move.effects.includes('quake')) { m.y -= hop(clock / 300) * .1 * k; m.x += Math.sin(clock / 25) * .015 * k }
      if (!move.effects.some((e) => e === 'shake' || e === 'spin')) m.r -= 7 * k
    }
    if (action === 'land') m.sy *= 1 - .18 * Math.max(0, Math.sin((clock / 420) * TAU))
    if (action === 'look') m.r -= 6
    this.inner.style.filter = move?.effects.includes('glow') ? `drop-shadow(0 0 ${Math.round(4 + 8 * hop(clock / 500))}px #ffe98a) brightness(1.15)` : ''
    this.inner.style.transform = `translate(${(m.x * h).toFixed(1)}px, ${(m.y * h).toFixed(1)}px) rotate(${m.r.toFixed(1)}deg) scale(${m.sx.toFixed(3)}, ${m.sy.toFixed(3)})`
    this.shape(this.cycle * .8)
  }

  moveOf(action: string): PetTemplate['moves'][number] | null {
    const i = /^move:(\d)$/.exec(action)
    return i ? this.d.pet.template.moves[Number(i[1])] ?? null : null
  }

  /** 噴出粒子；數量固定且播完就移除 */
  burst(action: string, x: number, y: number, h: number, dir: 1 | -1): void {
    for (const e of this.moveOf(action)?.effects ?? []) {
      const colors = COLOR[e]
      if (!colors) continue
      for (let i = 0; i < 12; i++) {
        const el = document.createElement('i'), a = Math.random(), size = h * (.05 + Math.random() * .07)
        el.className = `petfx fx-${e}`
        el.style.cssText = `width:${size}px;height:${size}px;background:${colors[i % colors.length]}`
        const up = e === 'smoke' || e === 'bubbles', ground = e === 'quake'
        const sx = up ? x + (a - .5) * h * .5 : ground ? x + (a - .5) * h : e === 'leaves' || e === 'zap' ? x + (a - .5) * h * .9 : x + dir * h * .42
        const sy = ground ? y - 3 : e === 'leaves' ? y - h : up ? y - h * .9 : y - h * .62
        const tx = up ? (Math.random() - .5) * h * .4 : ground ? (a - .5) * h * .8 : e === 'leaves' ? (Math.random() - .5) * h * .6 : e === 'zap' ? (Math.random() - .5) * h : dir * h * (.4 + Math.random() * .7)
        const ty = up ? -h * (.3 + Math.random() * .4) : ground ? -h * .2 * Math.random() : e === 'leaves' ? h * .9 : e === 'fire' ? (Math.random() - .5) * h * .3 : e === 'zap' ? (Math.random() - .5) * h * .7 : h * (.1 + Math.random() * .45)
        this.layer.append(el)
        const from = `translate(${sx}px, ${sy}px)`
        el.animate([{ transform: from, opacity: 0 }, { transform: from, opacity: 1, offset: .1 }, { transform: `translate(${sx + tx}px, ${sy + ty}px) scale(${e === 'smoke' ? 2.2 : .7})`, opacity: 0 }], { duration: 650 + Math.random() * 500, delay: i * 70, easing: 'ease-out', fill: 'both' }).finished.then(() => el.remove(), () => el.remove())
      }
    }
  }
}
