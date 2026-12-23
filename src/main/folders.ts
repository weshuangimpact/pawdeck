import { mkdirSync, readdirSync, realpathSync, rmdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const isDir = (p: string): boolean => { try { return statSync(p).isDirectory() } catch { return false } }

/** 比較用路徑：解開連結、不分大小寫 */
export function folderKey(p: string): string {
  let r = resolve(p)
  try { r = realpathSync.native(r) } catch { /* 不存在就用原路徑 */ }
  return r.replace(/[\\/]+$/, '').toLowerCase()
}

/** 工作根目錄下的子資料夾，最近更動的在前 */
export function listFolders(root: string): string[] {
  if (!root) return []
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => !/^[.$]/.test(e.name) && e.name !== 'System Volume Information' && (e.isDirectory() || (e.isSymbolicLink() && isDir(join(root, e.name)))))
      .map((e) => { let t = 0; try { t = statSync(join(root, e.name)).mtimeMs } catch { /* 無權限 */ } return { n: e.name, t } })
      .sort((a, b) => b.t - a.t).map((x) => x.n)
  } catch {
    return []
  }
}

/** 建立空的任務資料夾；已存在時回傳 false，絕不覆蓋 */
export function createFolder(path: string): boolean {
  try {
    mkdirSync(path)
    return true
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw e
  }
}

/** 只移除剛建立的空資料夾（rmdir 對非空資料夾會失敗） */
export function removeEmpty(path: string): void { try { rmdirSync(path) } catch { /* 留著無妨 */ } }
export function ensureRoot(path: string): void { mkdirSync(path, { recursive: true }) }
