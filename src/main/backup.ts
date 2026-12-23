import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Config } from '../shared/types'
import { normalize } from './config'
import { LEGACY_BACKUP_KEY } from './legacy'
import type { PetStore } from './petStore'

interface Backup { pawdeckBackup: 1; config: Partial<Config>; pets: { id: string; template: unknown; photo: string | null }[] }

/** 匯出內容只挑明列的欄位，SMTP 密碼（連加密後的）都不會帶出去 */
export function makeBackup(c: Config, pets: PetStore, dir: string): string {
  const { settings, tabs, activeTab } = c
  const out: Backup = {
    pawdeckBackup: 1, config: { version: 1, settings, tabs, activeTab },
    pets: pets.list().map((p) => { const f = join(dir, p.id, 'photo.png'); return { id: p.id, template: p, photo: existsSync(f) ? readFileSync(f).toString('base64') : null } })
  }
  return JSON.stringify(out, null, 2)
}

export function readBackup(text: string): { config: Config; pets: Backup['pets'] } {
  let b: Backup
  try { b = JSON.parse(text.replace(/^\uFEFF/, '')) as Backup } catch { throw new Error('這不是有效的備份檔') }
  if ((b?.pawdeckBackup ?? (b as unknown as Record<string, unknown>)?.[LEGACY_BACKUP_KEY]) !== 1 || !b.config?.settings || !Array.isArray(b.config.tabs)) throw new Error('這不是 PawDeck 的備份檔')
  return { config: normalize({ ...b.config, smtpPasswordEnc: '', bounds: undefined }), pets: Array.isArray(b.pets) ? b.pets : [] }
}

export function restorePets(pets: Backup['pets'], dir: string): void {
  for (const p of pets) {
    if (!/^c-[0-9a-f]{8}$/.test(p.id)) continue
    mkdirSync(join(dir, p.id), { recursive: true })
    writeFileSync(join(dir, p.id, 'template.json'), JSON.stringify(p.template, null, 2), 'utf8')
    if (typeof p.photo === 'string') writeFileSync(join(dir, p.id, 'photo.png'), Buffer.from(p.photo, 'base64'))
  }
}
