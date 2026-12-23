import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { defaultShortcuts } from '../shared/keys'
import { clampCount } from '../shared/layout'
import type { AgentConfig, Config, QuickCommand, Settings, SlotConfig, TabConfig } from '../shared/types'

export const defaultSettings = (): Settings => ({
  defaultSlots: 4, defaultCols: 0, defaultCommand: 'claude', emailEnabled: true, minTurnSec: 120, decisionSec: 120, workRoot: '', mailOkAt: 0, activityLog: true,
  pet: { current: 'acai', show: true, size: 'medium', energy: 'normal', bubbles: true, sound: false, focus: false },
  look: { theme: 'dark', font: 'Cascadia Mono', fontSize: 13, border: 1, contrast: false }, closeAction: 'tray', autostart: false, model: '', permission: '',
  quick: [{ id: 'progress', name: '回報進度', text: '用繁體中文簡短說明目前進度、還沒完成的事與下一步。', enter: true }], shortcuts: defaultShortcuts(),
  desktop: false, quiet: { enabled: false, from: '23:00', to: '07:00' }, channels: { done: 'both', decision: 'both', usage: 'both', error: 'pet', silent: 'both', lost: 'both', crash: 'both', resource: 'pet' }, usageWarn: [80, 95], resource: { cpu: 90, mem: 92, diskGb: 2 }, hooksWanted: false, silentMin: 10, keepAwake: true,
  smtp: { host: '', port: 465, secure: true, user: '', from: '', to: '' }
})
export const newSlot = (): SlotConfig => ({ id: randomUUID().slice(0, 8), agent: null })
export const newTab = (name: string, s: Settings): TabConfig => ({
  id: randomUUID().slice(0, 8), name, cols: s.defaultCols, slots: Array.from({ length: clampCount(s.defaultSlots) }, newSlot)
})
export function defaultConfig(): Config {
  return { version: 1, settings: defaultSettings(), smtpPasswordEnc: '', tabs: [], activeTab: '' }
}

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)

const cleanQuick = (q: unknown): QuickCommand[] => (Array.isArray(q) ? q : []).filter((x) => x && typeof x.name === 'string' && typeof x.text === 'string').map((x) => ({ id: str(x.id) || newSlot().id, name: x.name, text: x.text, enter: x.enter !== false }))

function cleanAgent(a: Partial<AgentConfig> | null | undefined): AgentConfig | null {
  if (!a || typeof a.cwd !== 'string') return null
  return { note: str(a.note), color: Number(a.color) || 0, cwd: a.cwd, command: str(a.command), email: a.email !== false, ...(a.quick?.length ? { quick: cleanQuick(a.quick) } : {}), ...(typeof a.silentMin === 'number' && a.silentMin >= 0 ? { silentMin: a.silentMin } : {}) }
}

const within = (v: unknown, min: number, max: number, d: number): number => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d }
export const cleanLimits = (r: Settings['resource']): Settings['resource'] => ({ cpu: within(r.cpu, 50, 100, 90), mem: within(r.mem, 50, 99, 92), diskGb: within(r.diskGb, 1, 500, 2) })

export function normalize(raw: Partial<Config>): Config {
  const d = defaultSettings()
  const settings: Settings = { ...d, ...raw.settings, smtp: { ...d.smtp, ...raw.settings?.smtp }, pet: { ...d.pet, ...raw.settings?.pet }, look: { ...d.look, ...raw.settings?.look }, quiet: { ...d.quiet, ...raw.settings?.quiet }, channels: { ...d.channels, ...raw.settings?.channels }, resource: cleanLimits({ ...d.resource, ...raw.settings?.resource }), shortcuts: { ...d.shortcuts, ...raw.settings?.shortcuts } }
  // 舊版沒有「回首頁」快捷鍵；使用者已把同一組按鍵給了別的功能就不搶
  if (raw.settings?.shortcuts && !('home' in raw.settings.shortcuts) && Object.entries(settings.shortcuts).some(([k, v]) => k !== 'home' && v === settings.shortcuts.home)) settings.shortcuts.home = ''
  settings.quick = cleanQuick(settings.quick)
  settings.look.fontSize = Math.min(24, Math.max(10, Number(settings.look.fontSize) || 13))
  settings.defaultSlots = clampCount(settings.defaultSlots)
  const tabs = (Array.isArray(raw.tabs) ? raw.tabs : []).map((t): TabConfig => ({
    id: str(t.id) || newSlot().id, name: str(t.name, '分頁'), cols: Number(t.cols) || 0,
    slots: (Array.isArray(t.slots) && t.slots.length ? t.slots : [newSlot()]).slice(0, 16).map((s) => ({ id: str(s.id) || newSlot().id, agent: cleanAgent(s.agent) }))
  }))
  return {
    version: 1, settings, smtpPasswordEnc: str(raw.smtpPasswordEnc), tabs, bounds: raw.bounds,
    activeTab: tabs.some((t) => t.id === raw.activeTab) ? raw.activeTab! : tabs[0]?.id ?? ''
  }
}

export class ConfigStore {
  constructor(private path: string, private onError: (t: string) => void) {}

  load(): Config {
    if (!existsSync(this.path)) return defaultConfig()
    try {
      return normalize(JSON.parse(readFileSync(this.path, 'utf8')) as Partial<Config>)
    } catch (e) {
      const bad = `${this.path}.bad-${Date.now()}`
      try { renameSync(this.path, bad) } catch { /* 保留原檔 */ }
      this.onError(`設定檔損壞，已另存為 ${bad} 並使用預設值（${(e as Error).message}）`)
      return defaultConfig()
    }
  }

  save(c: Config): void {
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      writeFileSync(`${this.path}.tmp`, JSON.stringify(c, null, 2), 'utf8')
      renameSync(`${this.path}.tmp`, this.path)
    } catch (e) {
      this.onError(`設定無法儲存：${(e as Error).message}`)
    }
  }
}
