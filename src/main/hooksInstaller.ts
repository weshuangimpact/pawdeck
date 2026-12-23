import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { ANY_MARK, isLegacyHook } from './legacy'
import { hasGitBash, isCurrentStatus, statusCommand, stripStatus } from './statusLine'
import type { HooksState } from '../shared/types'

/** StopFailure／Interrupt：API 錯誤與按 Esc 不會觸發 Stop，少了它們會一直停在「工作中」 */
export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Notification', 'Stop', 'SessionEnd', 'StopFailure', 'Interrupt'] as const

type Json = Record<string, unknown>
interface HookEntry { type?: string; command?: string }
interface HookGroup { matcher?: string; hooks?: HookEntry[] }

const isOurs = (h: HookEntry): boolean => (/PAWDECK_SLOT/.test(h.command ?? '') && /relay\.ps1/i.test(h.command ?? '')) || isLegacyHook(h.command ?? '')

export function relayCommand(relayPath: string): string {
  const p = relayPath.replace(/'/g, "''")
  return `if ($env:PAWDECK_SLOT) { Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force -ErrorAction SilentlyContinue; & '${p}' }`
}

function parse(text: string): Json {
  const v: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('settings.json 最外層不是物件')
  return v as Json
}

/** 沿用原檔的縮排、換行與 BOM */
function stringifyLike(obj: Json, original: string): string {
  const indent = /\n([ \t]+)"/.exec(original)?.[1] ?? '  '
  let out = JSON.stringify(obj, null, indent)
  if (/\n$/.test(original)) out += '\n'
  if (original.includes('\r\n')) out = out.replace(/\n/g, '\r\n')
  return (original.startsWith('\uFEFF') ? '\uFEFF' : '') + out
}

function strip(obj: Json): Json {
  const out = structuredClone(obj)
  const line = out.statusLine as { command?: unknown } | undefined
  const original = stripStatus(line?.command)
  if (original === null) delete out.statusLine
  else if (original !== undefined) out.statusLine = { ...line, command: original }
  const hooks = out.hooks as Record<string, HookGroup[]> | undefined
  if (!hooks || typeof hooks !== 'object') return out
  let removed = false
  for (const ev of Object.keys(hooks)) {
    if (!Array.isArray(hooks[ev])) continue
    const kept: HookGroup[] = []
    let touched = false
    for (const g of hooks[ev]) {
      if (!Array.isArray(g?.hooks) || !g.hooks.some(isOurs)) { kept.push(g); continue }
      touched = removed = true
      const rest = g.hooks.filter((h) => !isOurs(h))
      if (rest.length) kept.push({ ...g, hooks: rest })
    }
    if (touched && kept.length === 0) delete hooks[ev]
    else hooks[ev] = kept
  }
  if (removed && Object.keys(hooks).length === 0) delete out.hooks
  return out
}

/** 比對用：忽略原本就是空的 hooks 容器 */
function canon(obj: Json): string {
  const o = structuredClone(obj)
  const hooks = o.hooks as Record<string, unknown> | undefined
  if (hooks && typeof hooks === 'object') {
    for (const k of Object.keys(hooks)) if (Array.isArray(hooks[k]) && !(hooks[k] as unknown[]).length) delete hooks[k]
    if (!Object.keys(hooks).length) delete o.hooks
  }
  return JSON.stringify(o)
}

function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.pawdeck-tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, path)
}

/** 隨程式附上的腳本原始內容 */
export interface Scripts { relay: Buffer; status: Buffer }
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

export class HooksInstaller {
  constructor(private settingsPath: string, private relayPath: string, private statusExe: string, private bash = hasGitBash(), private scripts?: Scripts) {}

  private files(): { path: string; name: string; data: Buffer }[] {
    return this.scripts ? [{ path: this.relayPath, name: 'relay.ps1', data: this.scripts.relay }, { path: this.statusExe, name: 'pawdeck-status.exe', data: this.scripts.status }] : []
  }
  private manifest(): string { return join(dirname(this.relayPath), 'manifest.json') }

  /** 寫入腳本檔。force＝修復：被改過的檔案先備份再覆蓋；否則保留現狀，交給 status() 回報 */
  deploy(force = false): void {
    if (!this.scripts) return
    let known: Record<string, string> = {}
    try { known = JSON.parse(readFileSync(this.manifest(), 'utf8')) as Record<string, string> } catch { /* 第一次安裝 */ }
    mkdirSync(dirname(this.relayPath), { recursive: true })
    for (const f of this.files()) {
      const now = existsSync(f.path) ? readFileSync(f.path) : null
      if (now?.equals(f.data)) { known[f.name] = sha(f.data); continue }
      // 有紀錄而內容不符，代表是別的程式改掉或刪掉的；與紀錄相符則是舊版，直接更新
      const touched = !!known[f.name] && (!now || sha(now) !== known[f.name])
      if (touched && !force) continue
      if (touched && now) writeFileSync(`${f.path}.bak`, now)
      writeFileSync(f.path, f.data)
      known[f.name] = sha(f.data)
    }
    writeFileSync(this.manifest(), JSON.stringify(known), 'utf8')
  }

  private fileIssues(): string[] {
    return this.files().flatMap((f) => { try { return readFileSync(f.path).equals(f.data) ? [] : [`${f.name} 內容被改動`] } catch { return [`${f.name} 不存在或無法讀取`] } })
  }

  private target(): string {
    return existsSync(this.settingsPath) ? realpathSync(this.settingsPath) : this.settingsPath
  }

  private backups(): string[] {
    const dir = dirname(this.target())
    if (!existsSync(dir)) return []
    const name = basename(this.target()), mark = new RegExp(`^\\.${ANY_MARK}-bak-(.+)$`)
    const stamp = (f: string): string => (f.startsWith(name) ? mark.exec(f.slice(name.length))?.[1] ?? '' : '')
    return readdirSync(dir).filter(stamp).sort((a, b) => (stamp(a) < stamp(b) ? 1 : -1)).map((f) => join(dir, f))
  }

  status(): HooksState {
    const base = { installed: false, partial: false, issues: [] as string[], path: this.settingsPath }
    try {
      if (!existsSync(this.settingsPath)) return base
      const all = parse(readFileSync(this.settingsPath, 'utf8'))
      const hooks = (all.hooks ?? {}) as Record<string, HookGroup[]>
      const want = relayCommand(this.relayPath)
      const line = isCurrentStatus((all.statusLine as { command?: unknown } | undefined)?.command)
      const gone = HOOK_EVENTS.filter((ev) => !(Array.isArray(hooks[ev]) && hooks[ev].some((g) => g.hooks?.some((h) => h.command === want))))
      if (gone.length === HOOK_EVENTS.length && !line) return base
      const issues = [...(gone.length ? [`settings.json 缺少 hook：${gone.join('、')}`] : []), ...(line ? [] : ['settings.json 缺少 status line（用量監控）']), ...this.fileIssues()]
      return { ...base, installed: !issues.length, partial: issues.length > 0, issues }
    } catch (e) {
      return { ...base, error: `無法讀取設定檔：${(e as Error).message}` }
    }
  }

  /** settings.json 裡還有改名前的 hook 或 status line */
  hasLegacy(): boolean {
    try {
      const all = parse(readFileSync(this.settingsPath, 'utf8')), line = (all.statusLine as { command?: unknown } | undefined)?.command
      return (stripStatus(line) !== undefined && !isCurrentStatus(line)) || Object.values((all.hooks ?? {}) as Record<string, HookGroup[]>).some((gs) => Array.isArray(gs) && gs.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => isLegacyHook(h.command ?? ''))))
    } catch { return false }
  }

  install(): void {
    const path = this.target()
    this.deploy(true)
    const existed = existsSync(path)
    const original = existed ? readFileSync(path, 'utf8') : ''
    const before = existed ? parse(original) : {}
    mkdirSync(dirname(path), { recursive: true })
    if (existed) {
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '').slice(0, 18)
      copyFileSync(path, `${path}.pawdeck-bak-${stamp}`)
    }
    const next = strip(before)
    const hooks = (next.hooks ??= {}) as Record<string, HookGroup[]>
    for (const ev of HOOK_EVENTS) {
      const entry = { type: 'command', shell: 'powershell', command: relayCommand(this.relayPath),
        // claude 關閉時會連帶結束非同步 hook，SessionEnd 必須同步才送得出來
        ...(ev === 'SessionEnd' ? { timeout: 5 } : { async: true, timeout: 10 }) }
      hooks[ev] = [...(Array.isArray(hooks[ev]) ? hooks[ev] : []), { hooks: [entry] }]
    }
    const line = next.statusLine as { command?: unknown } | undefined
    next.statusLine = { type: 'command', ...line, command: statusCommand(this.statusExe, typeof line?.command === 'string' ? line.command : null, this.bash) }
    writeAtomic(path, stringifyLike(next, original))
  }

  remove(): void {
    const path = this.target()
    if (!existsSync(path)) return
    const current = readFileSync(path, 'utf8')
    const parsed = parse(current)
    const next = strip(parsed)
    const key = canon(next)
    if (JSON.stringify(next) === JSON.stringify(parsed)) return
    // 內容和某份備份相同就直接還原該檔的原始位元組，連排版都不變
    for (const b of this.backups()) {
      try {
        const old = parse(readFileSync(b, 'utf8'))
        if (JSON.stringify(strip(old)) === JSON.stringify(old) && canon(old) === key) {
          writeFileSync(`${path}.pawdeck-tmp`, readFileSync(b))
          renameSync(`${path}.pawdeck-tmp`, path)
          return
        }
      } catch { /* 壞掉的備份略過 */ }
    }
    if (key === '{}' && this.backups().length === 0) unlinkSync(path) // 安裝前本來就沒有這個檔
    else writeAtomic(path, stringifyLike(next, current))
  }
}
