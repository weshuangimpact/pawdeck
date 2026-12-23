import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AMOEBA, explain, looksMeaningful, sanitizeSvg, validateTemplate, type CustomPet, type PetDraft, type PetTemplate } from '../shared/petTemplate'
import { petPrompt } from './petModel'

const ID = /^c-[0-9a-f]{8}$/
const PNG = 'data:image/png;base64,'
const key = (s: string): string => s.normalize('NFKC').trim().toLowerCase()
interface Generated { template: PetTemplate; svg: string; svgRejected: boolean }

export class PetStore {
  /** 這次開啟期間產生過但沒套用的結果 */
  private memory = new Map<string, Generated>()
  private draft: PetDraft | null = null

  constructor(private dir: string, private ask: (prompt: string) => Promise<unknown>) {}

  /** 同樣文字已有模板就沿用；需要畫圖而舊的沒有圖時才重做 */
  private cached(what: string, draw: boolean): Generated | null {
    const m = this.memory.get(key(what))
    if (m && (!draw || m.svg || m.svgRejected || m.template.archetype === 'amoeba')) return m
    const p = this.list().find((x) => x.origin === 'model' && key(x.what) === key(what) && (!draw || x.svg || x.svgRejected || x.template.archetype === 'amoeba'))
    return p ? { template: p.template, svg: p.svg, svgRejected: p.svgRejected } : null
  }

  async generate(o: { what: string; name: string; image: string | null; fresh?: boolean }): Promise<PetDraft> {
    const what = [...String(o.what ?? '')].slice(0, 30).join('')
    const image = o.image ? checkImage(o.image) : null
    const base = { id: `c-${randomUUID().slice(0, 8)}`, name: [...String(o.name ?? '').trim()].slice(0, 12).join('') || '阿財', what, createdAt: Date.now() }
    const finish = (origin: CustomPet['origin'], g: Generated, reason = ''): PetDraft => {
      const look: CustomPet['look'] = image ? 'photo' : g.template.archetype === 'amoeba' ? 'amoeba' : g.svg ? 'drawn' : 'silhouette'
      const pet: CustomPet = { ...base, origin, look, svgRejected: g.svgRejected, svg: g.svg, template: g.template, explanation: '' }
      pet.explanation = explain(pet, reason)
      return (this.draft = { pet, image })
    }
    const amoeba: Generated = { template: AMOEBA, svg: '', svgRejected: false }
    if (!looksMeaningful(what)) return finish('unrecognized', amoeba)
    const hit = o.fresh ? null : this.cached(what, !image)
    if (hit) return finish('model', hit)
    let raw: unknown
    try {
      raw = await this.ask(petPrompt(what, !image))
    } catch (e) {
      return finish('failed', amoeba, (e as Error).message)
    }
    const template = validateTemplate(raw)
    if (!template) return finish('failed', amoeba, '模型回傳的模板沒有通過檢查')
    if (!template.recognized) return finish('unrecognized', amoeba)
    const rawSvg = (raw as { svg?: unknown }).svg
    const svg = !image && typeof rawSvg === 'string' ? sanitizeSvg(rawSvg) ?? '' : ''
    const g = { template, svg, svgRejected: !image && !svg && template.archetype !== 'amoeba' }
    this.memory.set(key(what), g)
    return finish('model', g)
  }

  /** 儲存目前的草稿，回傳造型 id */
  apply(id: string): string {
    if (this.draft?.pet.id !== id) throw new Error('這份造型已過期，請重新產生')
    const { pet, image } = this.draft
    const dir = join(this.dir, id)
    mkdirSync(dir, { recursive: true })
    if (image) writeFileSync(join(dir, 'photo.png'), Buffer.from(image.slice(PNG.length), 'base64'))
    writeFileSync(join(dir, 'template.json'), JSON.stringify(pet, null, 2), 'utf8')
    this.draft = null
    return id
  }

  /** 從磁碟讀回來的資料同樣重新驗證，檔案被改過也不會執行到不該有的內容 */
  private read(id: string): CustomPet | null {
    if (!ID.test(id)) return null
    try {
      const p = JSON.parse(readFileSync(join(this.dir, id, 'template.json'), 'utf8')) as CustomPet
      const template = validateTemplate(p.template)
      if (!template) return null
      const svg = p.svg ? sanitizeSvg(p.svg) ?? '' : ''
      return { ...p, id, template, svg, name: String(p.name), what: String(p.what), explanation: String(p.explanation), look: p.look === 'drawn' && !svg ? 'silhouette' : p.look }
    } catch {
      return null
    }
  }
  list(): CustomPet[] {
    if (!existsSync(this.dir)) return []
    return readdirSync(this.dir).flatMap((d) => this.read(d) ?? []).sort((a, b) => a.createdAt - b.createdAt)
  }
  load(id: string): PetDraft | null {
    const pet = this.read(id)
    if (!pet) return null
    const file = join(this.dir, id, 'photo.png')
    return { pet, image: pet.look === 'photo' && existsSync(file) ? PNG + readFileSync(file).toString('base64') : null }
  }
  remove(id: string): void { if (ID.test(id)) rmSync(join(this.dir, id), { recursive: true, force: true }) }
}

function checkImage(url: string): string {
  const buf = url.startsWith(PNG) ? Buffer.from(url.slice(PNG.length), 'base64') : Buffer.alloc(0)
  if (buf.length < 24 || buf.length > 8 * 1024 * 1024 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('圖片格式不正確或太大')
  return PNG + buf.toString('base64')
}
