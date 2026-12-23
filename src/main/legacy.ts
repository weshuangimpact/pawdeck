/**
 * 從 AgentDeck（PawDeck 1.1.0 以前的名稱）升級。
 * 程式裡只有這個檔案會出現舊名稱；其他地方一律由這裡取用。
 */
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const LEGACY_NAME = 'AgentDeck'
/** Electron 在 Windows 登錄檔中登記開機啟動的名稱 */
export const LEGACY_LOGIN_ITEM = `electron.app.${LEGACY_NAME}`
/** 活動紀錄標記、settings.json 備份檔名：新舊都認得 */
export const ANY_MARK = '(?:pawdeck|agentdeck)'
export const LEGACY_BACKUP_KEY = 'agentdeckBackup'
export const isLegacyHook = (command: string): boolean => /AGENTDECK_SLOT/.test(command) && /relay\.ps1/i.test(command)

// config.json 放最後：它存在就代表已經搬完
const FILES = ['Local State', 'notifications.json', 'held-mail.json', 'usage.json']
const DIRS = ['activity', 'pets']
const NOTE = '已搬移到 PawDeck.txt'

export type Migration = { state: 'none' } | { state: 'done'; files: number } | { state: 'running' } | { state: 'failed'; error: string }

/** 執行中的 Chromium 會獨佔 lockfile，結束（含當掉）後系統會自動刪除 */
function inUse(dir: string): boolean {
  const lock = join(dir, 'lockfile')
  if (!existsSync(lock)) return false
  try { closeSync(openSync(lock, 'r+')); return false } catch { return existsSync(lock) }
}

const walk = (root: string, rel: string): string[] => readdirSync(join(root, rel), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(root, join(rel, e.name)) : e.isFile() ? [join(rel, e.name)] : []))
const sha = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex')

/**
 * 把舊資料夾的設定、分頁、通知、活動紀錄與自訂造型複製過來並逐檔核對，舊資料夾不刪不改。
 * 必須在 app ready 之前呼叫：Local State 內有 SMTP 密碼的加密金鑰，Chromium 啟動時就會讀取。
 */
export function migrate(from: string, to: string): Migration {
  if (!existsSync(join(from, 'config.json')) || existsSync(join(to, 'config.json'))) return { state: 'none' }
  if (inUse(from)) return { state: 'running' }
  try {
    const list = [...FILES.filter((f) => existsSync(join(from, f))), ...DIRS.filter((d) => existsSync(join(from, d))).flatMap((d) => walk(from, d)), 'config.json']
    for (const f of list) {
      // 先核對暫存檔再就定位，中途失敗不會留下「看起來已搬完」的狀態
      const src = join(from, f), dst = join(to, f), tmp = `${dst}.tmp`
      mkdirSync(dirname(dst), { recursive: true })
      copyFileSync(src, tmp)
      if (sha(src) !== sha(tmp)) throw new Error(`${f} 複製後內容不一致`)
      renameSync(tmp, dst)
    }
    try {
      writeFileSync(join(from, NOTE), `${LEGACY_NAME} 已改名為 PawDeck。\r\n\r\n這裡的設定、分頁、通知、活動紀錄與自訂造型已於 ${new Date().toLocaleString('zh-TW', { hour12: false })} 複製到：\r\n${to}\r\n\r\n這個資料夾沒有被更動，PawDeck 也不會再使用它。確認 PawDeck 一切正常後可以自行刪除。\r\n`, 'utf8')
    } catch { /* 說明檔寫不進去不影響搬移 */ }
    return { state: 'done', files: list.length }
  } catch (e) {
    return { state: 'failed', error: (e as Error).message }
  }
}
