import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import defaultDef from '../../resources/pet/pet.json?raw'
import defaultSvg from '../../resources/pet/acai.svg?raw'

interface Def { builtin?: number; svg?: string; actions?: Record<string, { frames?: string[] }> }
const MIME: Record<string, string> = { '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.jpg': 'image/jpeg' }

/** 讀取造型包；資料夾沒有內容時放入內建造型，使用者換過的（沒有 builtin 欄位）不會被覆蓋 */
export function loadPetPack(dir: string, onError: (t: string) => void): { def: Def; svg: string; images: Record<string, string> } {
  const builtin = JSON.parse(defaultDef) as Def
  const file = join(dir, 'pet.json')
  try {
    const current = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Def) : null
    if (!current || (current.builtin !== undefined && current.builtin < builtin.builtin!)) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, defaultDef, 'utf8')
      writeFileSync(join(dir, 'acai.svg'), defaultSvg, 'utf8')
    }
    const def = JSON.parse(readFileSync(file, 'utf8')) as Def
    if (!def.actions?.sit) throw new Error('pet.json 至少要有 sit 動作')
    const images: Record<string, string> = {}
    for (const f of Object.values(def.actions).flatMap((a) => a.frames ?? [])) {
      const mime = MIME[extname(f).toLowerCase()]
      if (mime && basename(f) === f) images[f] = `data:${mime};base64,${readFileSync(join(dir, f)).toString('base64')}`
    }
    return { def, svg: def.svg && basename(def.svg) === def.svg ? readFileSync(join(dir, def.svg), 'utf8') : '', images }
  } catch (e) {
    onError(`阿財造型包無法讀取，改用內建造型：${(e as Error).message}`)
    return { def: builtin, svg: defaultSvg, images: {} }
  }
}
