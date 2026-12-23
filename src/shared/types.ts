import type { ShortcutMap } from './keys'
import type { ResourceLimits } from './resources'

export type SlotStatus = 'empty' | 'stopped' | 'idle' | 'working' | 'waiting' | 'permission' | 'silent' | 'ended'

export const STATUS_TEXT: Record<SlotStatus, string> = {
  empty: '空格',
  stopped: '未啟動',
  idle: '閒置',
  working: '工作中',
  waiting: '等你回覆',
  permission: '等待授權',
  silent: '久無動靜',
  ended: '已結束'
}

export interface AgentConfig {
  note: string
  color: number
  cwd: string
  /** 空字串＝只開 PowerShell */
  command: string
  email: boolean
  /** 這一格專用的快速指令 */
  quick?: QuickCommand[]
  /** 久無動靜門檻（分鐘），0＝不偵測；沒填＝用全域設定 */
  silentMin?: number
}

export interface QuickCommand { id: string; name: string; text: string; enter: boolean }
export type NoticeType = 'done' | 'decision' | 'usage' | 'error' | 'silent' | 'lost' | 'crash' | 'resource'
export type Channel = 'both' | 'pet' | 'off'
export interface Notice {
  id: string
  at: number
  type: NoticeType
  /** 分頁／備註，系統訊息為空字串 */
  source: string
  tab?: string
  slot?: string
  /** 訊息附帶的按鈕：前往 Hooks 檢查與修復 */
  action?: 'hooks'
  text: string
  important: boolean
  read: boolean
}
export type WindowKey = 'five_hour' | 'seven_day'
export interface UsageWindow { percent: number; resetsAt: number; at: number }
export type UsageSnapshot = Record<WindowKey, UsageWindow | null>
export type PermissionMode = '' | 'acceptEdits' | 'plan' | 'bypassPermissions'

export interface SlotConfig {
  id: string
  agent: AgentConfig | null
}

export interface TabConfig {
  id: string
  name: string
  /** 0＝自動 */
  cols: number
  slots: SlotConfig[]
}

export interface SmtpConfig {
  host: string
  port: number
  secure: boolean
  user: string
  from: string
  to: string
}

export interface PetSettings {
  show: boolean
  /** acai＝內建阿財，其他為自訂造型 id */
  current: string
  size: 'small' | 'medium' | 'large'
  energy: 'quiet' | 'normal' | 'lively'
  bubbles: boolean
  sound: boolean
  /** 專心模式：只待在角落 */
  focus: boolean
}

export interface Settings {
  defaultSlots: number
  defaultCols: number
  defaultCommand: string
  emailEnabled: boolean
  minTurnSec: number
  decisionSec: number
  smtp: SmtpConfig
  /** 工作根目錄；新任務的資料夾建在這裡 */
  workRoot: string
  /** 上次成功寄出信件的時間；SMTP 設定改變後歸零 */
  mailOkAt: number
  activityLog: boolean
  pet: PetSettings
  look: { theme: 'dark' | 'light' | 'system'; font: string; fontSize: number; border: number; contrast: boolean }
  closeAction: 'ask' | 'tray' | 'quit'
  autostart: boolean
  model: string
  permission: PermissionMode
  quick: QuickCommand[]
  shortcuts: ShortcutMap
  desktop: boolean
  quiet: { enabled: boolean; from: string; to: string }
  channels: Record<NoticeType, Channel>
  usageWarn: [number, number]
  /** 硬體資源警告門檻 */
  resource: ResourceLimits
  /** 使用者裝過 hooks；之後不見了要提醒 */
  hooksWanted: boolean
  /** 工作中超過幾分鐘沒動靜就提醒，0＝不偵測 */
  silentMin: number
  /** 有 agent 工作中時不讓電腦睡眠 */
  keepAwake: boolean
}

export interface Config {
  version: 1
  settings: Settings
  /** safeStorage 加密後的 base64，永遠不送到畫面端 */
  smtpPasswordEnc: string
  tabs: TabConfig[]
  /** 最後操作的分頁；沒有任何分頁時為空字串 */
  activeTab: string
  bounds?: { x: number; y: number; width: number; height: number; maximized: boolean }
}

export interface SlotRuntime {
  status: SlotStatus
  /** PTY 是否存在 */
  alive: boolean
  /** 每次啟動 PTY 加一，畫面端據此重建終端機 */
  generation: number
  turnStart: number | null
  lastTurnMs: number | null
  statusSince: number
  needLogin: boolean
  /** 等你回覆的原因：做完了、需要輸入（含錯誤）、被中斷 */
  waitKind: 'done' | 'input' | 'interrupted' | null
  /** 最後動靜時間；只在狀態變化時送到畫面 */
  lastActivity: number
  /** 遺失的 hook 事件數 */
  lost: number
  /** claude 已啟動但沒收到任何 hook */
  hookless: boolean
}

export interface AppError {
  id: string
  at: number
  text: string
}

export interface HooksState {
  installed: boolean
  partial: boolean
  /** 具體哪裡不對，空陣列＝正常 */
  issues: string[]
  path: string
  error?: string
}

export interface AuthState {
  checked: boolean
  loggedIn: boolean
  email?: string
  plan?: string
  error?: string
}

export interface RecentProject { cwd: string; note: string; at: number; /** 上次最後訊息的第一行 */ text: string }

export interface Snapshot {
  settings: Settings
  hasSmtpPassword: boolean
  tabs: TabConfig[]
  activeTab: string
  runtime: Record<string, SlotRuntime>
  errors: AppError[]
  hooks: HooksState
  auth: AuthState
  canReopenTab: boolean
  helper: SlotRuntime
  /** 首頁內嵌的登入終端機 */
  login: SlotRuntime
  /** 最近用過的資料夾，新的在前 */
  recent: RecentProject[]
  /** 上次異常中止時還在執行的格子 */
  recovery: { reason: string; at: number; slots: string[] } | null
  /** 睡眠阻擋器目前是否啟用 */
  awake: boolean
  usage: UsageSnapshot
  unread: number
  /** 最新一則重要通知，阿財用泡泡說 */
  alert: { id: string; text: string } | null
  paths: { data: string; config: string; logs: string }
}

/** 需要使用者確認的動作：回傳受影響的格子，畫面確認後以 force 再送一次 */
export interface ConfirmNeeded {
  /** running＝會中斷執行中的格子；shared＝與其他格共用資料夾 */
  kind: 'running' | 'shared'
  confirm: { name: string; status: string }[]
}
export type ActionResult = { ok: true; id?: string } | { ok: false; error: string; exists?: string } | ConfirmNeeded

export type Action =
  | { type: 'addTab' }
  | { type: 'renameTab'; tab: string; name: string }
  | { type: 'moveTab'; tab: string; to: number }
  | { type: 'selectTab'; tab: string }
  | { type: 'closeTab'; tab: string; force?: boolean }
  | { type: 'reopenTab' }
  | { type: 'resizeTab'; tab: string; count: number; force?: boolean }
  | { type: 'setTabCols'; tab: string; cols: number }
  | { type: 'createAgent'; slot: string; agent: AgentConfig; newTask?: string; allowShared?: boolean }
  | { type: 'updateAgent'; slot: string; patch: Partial<AgentConfig> }
  | { type: 'startSlot'; slot: string; command?: string; force?: boolean; allowShared?: boolean }
  | { type: 'continueSlot'; slot: string; allowShared?: boolean }
  | { type: 'continueAll'; allowShared?: boolean }
  | { type: 'loginSlot'; slot: string }
  | { type: 'startLogin' }
  | { type: 'stopLogin' }
  /** 開在新分頁 */
  | { type: 'openAgent'; agent: AgentConfig; newTask?: string; allowShared?: boolean }
  /** 從最近的專案續接或重新開始 */
  | { type: 'openRecent'; cwd: string; note: string; resume: boolean; allowShared?: boolean }
  | { type: 'closeSlot'; slot: string; force?: boolean }
  | { type: 'setWorkRoot'; path: string }
  | { type: 'saveSettings'; patch: Partial<Settings> }
  | { type: 'setSmtpPassword'; password: string }
  | { type: 'sendTestMail' }
  | { type: 'startHelper' }
  | { type: 'stopHelper' }
  | { type: 'installHooks' }
  | { type: 'removeHooks' }
  | { type: 'dismissRecovery' }
  | { type: 'refreshAuth' }
  | { type: 'dismissError'; id: string }

export const COLORS = ['#4c8dff', '#34c38f', '#f2a33a', '#ef6461', '#b07cf7', '#2bc4d8', '#e879b9', '#9aa5b1']
export const MAX_SLOTS = 16
