/** 自訂造型的模板：純資料。模型的回覆一律經過這裡驗證，內建清單以外的名稱都不接受。 */
export const ARCHETYPES = {
  quadruped: '四足行走', biped: '雙足行走', hopper: '跳躍', crawler: '爬行／蠕動', flyer: '飛行／拍翅', swimmer: '游動', multileg: '多足', wheeled: '輪式／履帶', floater: '漂浮', amoeba: '變形蟲'
} as const
export type Archetype = keyof typeof ARCHETYPES
export const EFFECTS = { shake: '甩動', water: '噴水', fire: '噴火', smoke: '冒煙', glow: '發光', spin: '旋轉', zap: '放電', leaves: '掉葉子', bubbles: '冒泡泡', quake: '震動地面' } as const
export type Effect = keyof typeof EFFECTS
export const REST_POSES = { sit: '坐下', lie: '趴下', hover: '飄著', sway: '輕輕搖晃' } as const
export type RestPose = keyof typeof REST_POSES

export interface Move { name: string; effects: Effect[]; line: string }
export interface PetParams { speed: number; weight: number; sway: number; liveliness: number; bounce: number; squash: number; rest: RestPose }
export interface PetTemplate {
  recognized: boolean
  interpretation: string
  archetype: Archetype
  params: PetParams
  moves: Move[]
  sound: string
  /** 各狀態使用的招牌動作（moves 的索引） */
  reactions: { done: number; waiting: number; idle: number }
}
/** model＝模型產生；unrecognized＝看不出是什麼；failed＝逾時或失敗 */
export type Origin = 'model' | 'unrecognized' | 'failed'
export type Look = 'photo' | 'drawn' | 'silhouette' | 'amoeba'

export interface CustomPet {
  id: string
  name: string
  what: string
  origin: Origin
  look: Look
  /** 模型的圖沒有通過消毒 */
  svgRejected: boolean
  svg: string
  template: PetTemplate
  explanation: string
  createdAt: number
}
export interface PetDraft { pet: CustomPet; image: string | null }

const RANGE = { speed: [.4, 2], weight: [0, 1], sway: [0, 1], liveliness: [0, 1], bounce: [0, 1], squash: [0, 1] } as const
const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === 'string' && Object.hasOwn(o, k)
// eslint-disable-next-line no-control-regex
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? [...v.replace(/[\u0000-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('') : '')

/** 驗證模型回傳的模板；不合格回傳 null。多出來的欄位全部丟棄 */
export function validateTemplate(raw: unknown): PetTemplate | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.recognized !== 'boolean') return null
  if (!r.recognized) return { ...AMOEBA }
  const p = r.params as Record<string, unknown> | undefined
  if (!has(ARCHETYPES, r.archetype) || !p || typeof p !== 'object' || !has(REST_POSES, p.rest)) return null
  const params = { rest: p.rest } as PetParams
  for (const [k, [lo, hi]] of Object.entries(RANGE) as [keyof typeof RANGE, readonly [number, number]][]) {
    const v = p[k]
    if (typeof v !== 'number' || !Number.isFinite(v)) return null
    params[k] = Math.min(hi, Math.max(lo, v))
  }
  if (!Array.isArray(r.moves) || r.moves.length < 2 || r.moves.length > 4) return null
  const moves: Move[] = []
  for (const m of r.moves as Record<string, unknown>[]) {
    const name = clean(m?.name, 12)
    if (!name || !Array.isArray(m.effects) || !m.effects.length || m.effects.length > 3 || !m.effects.every((e) => has(EFFECTS, e))) return null
    moves.push({ name, effects: [...new Set(m.effects as Effect[])], line: clean(m.line, 20) })
  }
  const interpretation = clean(r.interpretation, 60), sound = clean(r.sound, 12)
  const re = (r.reactions ?? {}) as Record<string, unknown>
  const idx = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < moves.length ? (v as number) : -1)
  const reactions = { done: idx(re.done), waiting: idx(re.waiting), idle: idx(re.idle) }
  if (!interpretation || !sound || Object.values(reactions).includes(-1)) return null
  return { recognized: true, interpretation, archetype: r.archetype, params, moves, sound, reactions }
}

export const AMOEBA: PetTemplate = {
  recognized: false, interpretation: '看不出是什麼', archetype: 'amoeba',
  params: { speed: .6, weight: .3, sway: .5, liveliness: .4, bounce: .2, squash: .8, rest: 'sway' },
  moves: [{ name: '冒泡泡', effects: ['bubbles'], line: '咕嚕' }, { name: '抖一抖', effects: ['shake'], line: '噗啾' }],
  sound: '啵～', reactions: { done: 0, waiting: 1, idle: 0 }
}

/** 呼叫模型前的本機檢查：空白、只有符號、重複字元 */
export function looksMeaningful(text: string): boolean {
  const letters = [...text.normalize('NFKC').toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c))
  if (!letters.length || !letters.some((c) => /\p{L}/u.test(c))) return false
  return !(letters.length >= 3 && new Set(letters).size === 1)
}

const TAGS = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'defs', 'linearGradient', 'radialGradient', 'stop'])
const ATTRS = new Set(['xmlns', 'viewBox', 'width', 'height', 'id', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'fx', 'fy', 'points', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
  'fill-opacity', 'stroke-opacity', 'fill-rule', 'opacity', 'transform', 'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'style'])

/** 嚴格白名單：出現任何清單以外的標籤、屬性或值就整份拒絕，不嘗試修補 */
export function sanitizeSvg(input: string): string | null {
  const s = input.trim()
  if (s.length > 60_000 || !/^<svg[\s>]/.test(s) || !/<\/svg>$/.test(s) || !/\sviewBox="[\d\s.,-]+"/.test(s)) return null
  const stack: string[] = []
  let pos = 0, shapes = 0
  const tag = /<(\/?)([A-Za-z]+)((?:\s+[A-Za-z][\w-]*\s*=\s*"[^"<>]*")*)\s*(\/?)>/y
  while (pos < s.length) {
    const lt = s.indexOf('<', pos)
    const text = s.slice(pos, lt < 0 ? undefined : lt)
    if (text.trim()) return null
    if (lt < 0) break
    tag.lastIndex = lt
    const m = tag.exec(s)
    if (!m || !TAGS.has(m[2])) return null
    if (m[1]) { if (m[3] || m[4] || stack.pop() !== m[2]) return null } else {
      for (const a of m[3].matchAll(/([A-Za-z][\w-]*)\s*=\s*"([^"]*)"/g)) {
        const [, k, v] = a
        if (!ATTRS.has(k) || /[&\\]|javascript|expression|import|@/i.test(v)) return null
        if (k === 'xmlns' ? v !== 'http://www.w3.org/2000/svg' : /:\/\/|data:/i.test(v)) return null
        if (/url\s*\(/i.test(v) && !/^[^(]*url\(#[\w-]+\)[^(]*$/i.test(v)) return null
      }
      if (/^(path|circle|ellipse|rect|polygon|polyline)$/.test(m[2])) shapes++
      if (!m[4]) stack.push(m[2])
      else if (m[2] === 'svg') return null
    }
    pos = tag.lastIndex
    if (!stack.length && pos < s.length) return null
  }
  if (stack.length || !shapes) return null
  return s.includes('xmlns=') ? s : s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
}

/** 「套用結果」的白話說明 */
export function explain(p: Pick<CustomPet, 'what' | 'origin' | 'look' | 'svgRejected' | 'template'>, reason = ''): string {
  const what = p.what.trim(), t = p.template
  const photo = p.look === 'photo'
  if (p.origin === 'failed') return `這次沒能產生動作模板（原因：${reason}），先暫用變形蟲${photo ? '，你上傳的照片會放在牠身體裡' : ''}。你可以按「重新產生」再試一次。`
  if (p.origin === 'unrecognized') return `${what ? `因為你填的「${what}」我看不出是什麼` : '因為「這是什麼」沒有填內容'}，所以改用變形蟲模板。${photo ? '你上傳的照片會放在變形蟲身體裡一起晃動。' : ''}`
  const pace = t.params.speed < .8 ? '走得慢' : t.params.speed > 1.3 ? '動得快' : '速度中等'
  const step = t.params.weight > .65 ? '步伐重' : t.params.weight < .35 ? '動作輕盈' : '步伐適中'
  const look = photo ? `動作依你填的「${what}」決定，外觀用你上傳的照片。`
    : p.svgRejected ? '你沒有上傳照片，我畫的圖沒有通過安全檢查，所以外觀改用內建剪影。'
    : p.look === 'amoeba' ? '你沒有上傳照片，外觀用內建的變形蟲造型。'
    : p.look === 'silhouette' ? '你沒有上傳照片，外觀用內建剪影。' : '你沒有上傳照片，我畫了一張簡單的圖當外觀。'
  return `你填的是「${what}」，我理解成：${t.interpretation.replace(/[。.]$/, '')}。動作用「${ARCHETYPES[t.archetype]}」，${pace}、${step}；招牌動作：${t.moves.map((m) => m.name).join('、')}。${look}`
}
