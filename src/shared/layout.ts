import type { SlotConfig, SlotRuntime, SlotStatus } from './types'
import { MAX_SLOTS } from './types'

export function clampCount(n: unknown): number {
  const v = Math.round(Number(n))
  return Number.isFinite(v) ? Math.min(MAX_SLOTS, Math.max(1, v)) : 4
}

/** 欄數：依格數決定；視窗是直的就把欄列對調 */
export function columnsFor(count: number, manual: number, aspect = 1.6): number {
  if (manual > 0) return Math.min(manual, count)
  const cols = count <= 1 ? 1 : count <= 4 ? 2 : count <= 6 ? 3 : count <= 8 ? 4 : count === 9 ? 3 : 4
  if (count === 3 && aspect > 1.2) return 3
  return aspect < 1 ? Math.max(1, Math.ceil(count / cols)) : cols
}

/** 需要使用者同意才能動的格子：PTY 還在跑且未結束，或還原後尚未續接 */
export function isProtected(slot: SlotConfig, rt: SlotRuntime | undefined): boolean {
  if (!slot.agent) return false
  const s: SlotStatus = rt?.status ?? 'stopped'
  return s !== 'ended' && s !== 'empty'
}

/** 縮減格數時挑要移除的格子：空格 → 已結束 → 未啟動 → 執行中，同類從最後面開始 */
export function pickRemovals(slots: SlotConfig[], rt: Record<string, SlotRuntime>, count: number): SlotConfig[] {
  const rank = (s: SlotConfig): number => {
    if (!s.agent) return 0
    const st = rt[s.id]?.status ?? 'stopped'
    return st === 'ended' ? 1 : st === 'stopped' ? 2 : 3
  }
  return slots
    .map((s, i) => ({ s, i, r: rank(s) }))
    .sort((a, b) => a.r - b.r || b.i - a.i)
    .slice(0, Math.max(0, slots.length - count))
    .map((x) => x.s)
}

export function baseName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? p
}

export function shortPath(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts.length <= 2 ? p : `…\\${parts.slice(-2).join('\\')}`
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h) return `${h} 小時 ${m} 分`
  if (m) return `${m} 分 ${s % 60} 秒`
  return `${s} 秒`
}

export function isClaudeCommand(cmd: string): boolean {
  return /^\s*(&\s*)?["']?([^"']*[\\/])?claude(\.exe|\.cmd)?["']?(\s|$)/i.test(cmd)
}

/** 續接指令：claude 類指令補上 --continue，其他照原樣 */
export function continueCommand(cmd: string): string {
  if (!isClaudeCommand(cmd) || /\s(--continue|-c|--resume|-r)(\s|$)/.test(cmd)) return cmd
  return cmd.replace(/^(\s*(?:&\s*)?(?:"[^"]*"|'[^']*'|\S+))/, '$1 --continue')
}

/** 任務名稱 → 合法的 Windows 資料夾名稱；無法使用時回傳空字串 */
export function safeFolderName(name: string): string {
  // eslint-disable-next-line no-control-regex
  let s = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 100).replace(/[. ]+$/, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = `_${s}`
  return /^[._]*$/.test(s) ? '' : s
}

/** 在 claude 指令後加上模型與權限模式；其他指令原樣不動 */
export function composeCommand(cmd: string, model: string, permission: string): string {
  if (!isClaudeCommand(cmd)) return cmd
  const flags = [/^[\w.[\]:-]+$/.test(model) && !/\s--model[\s=]/.test(cmd) ? `--model ${model}` : '', permission && !/\s--(permission-mode|dangerously-skip-permissions)\b/.test(cmd) ? `--permission-mode ${permission}` : ''].filter(Boolean).join(' ')
  return flags ? cmd.replace(/^(\s*(?:&\s*)?(?:"[^"]*"|'[^']*'|\S+))/, `$1 ${flags}`) : cmd
}
