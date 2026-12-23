/** 可自訂的快捷鍵。# 代表數字 1–9 */
export const SHORTCUTS = {
  home: ['回首頁', 'Ctrl+Shift+H'],
  newTab: ['新分頁', 'Ctrl+T'], nextTab: ['下一個分頁', 'Ctrl+Tab'], prevTab: ['上一個分頁', 'Ctrl+Shift+Tab'], tabN: ['跳到第 N 個分頁', 'Ctrl+#'],
  slotN: ['跳到第 N 格', 'Alt+#'], zoom: ['放大目前這格', 'Ctrl+Shift+M'], ask: ['開啟問阿財', 'Ctrl+Shift+A'], nextPending: ['跳到下一個待處理', 'Ctrl+Shift+J']
} as const
export type ShortcutId = keyof typeof SHORTCUTS
export type ShortcutMap = Record<ShortcutId, string>
export const defaultShortcuts = (): ShortcutMap => Object.fromEntries(Object.entries(SHORTCUTS).map(([k, v]) => [k, v[1]])) as ShortcutMap

/** 終端機本身要用的按鍵，不可拿來當快捷鍵 */
const RESERVED = new Set(['Ctrl+C', 'Ctrl+V', 'Ctrl+D', 'Ctrl+Z', 'Shift+Enter', 'Shift+Tab'])
interface KeyLike { ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey?: boolean; code: string; key: string }

/** 把按鍵事件轉成「Ctrl+Shift+M」；只按修飾鍵時回傳空字串 */
export function comboOf(e: KeyLike): string {
  const m = /^(?:Key([A-Z])|Digit(\d)|(F\d{1,2}|Tab|Enter|Space|Arrow\w+|Home|End|PageUp|PageDown|Insert|Delete|Comma|Period|Slash|Semicolon|Backquote|Minus|Equal))$/.exec(e.code)
  if (!m || e.metaKey) return ''
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', m[1] ?? m[2] ?? m[3]].filter(Boolean).join('+')
}
export function matchShortcut(map: ShortcutMap, e: KeyLike): { id: ShortcutId; n: number } | null {
  const c = comboOf(e)
  if (!c) return null
  const digit = /^(.*\+)([1-9])$/.exec(c)
  for (const [id, v] of Object.entries(map) as [ShortcutId, string][]) {
    if (v === c) return { id, n: 0 }
    if (digit && v === `${digit[1]}#`) return { id, n: Number(digit[2]) }
  }
  return null
}
/** 回傳衝突說明；沒有衝突回傳空字串 */
export function conflict(map: ShortcutMap, id: ShortcutId, combo: string): string {
  if (!combo) return ''
  if (RESERVED.has(combo)) return `${combo} 是終端機要用的按鍵`
  if (!/^(Ctrl|Alt)\+|^F\d/.test(combo)) return '要搭配 Ctrl 或 Alt（或使用功能鍵），否則會影響打字'
  const family = (s: string): string => s.replace(/\+[1-9]$/, '+#')
  for (const [k, v] of Object.entries(map) as [ShortcutId, string][]) if (k !== id && v && (v === combo || (v.endsWith('#') && v === family(combo)) || (combo.endsWith('#') && family(v) === combo))) return `與「${SHORTCUTS[k][0]}」重複`
  return ''
}
