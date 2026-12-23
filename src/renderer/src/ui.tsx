import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Action, ActionResult, Snapshot } from '../../shared/types'

export function useNow(active: boolean, every = 1000): number {
  const [now, set] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    set(Date.now())
    const t = setInterval(() => set(Date.now()), every)
    return () => clearInterval(t)
  }, [active, every])
  return now
}

/** 送出動作；需要確認時先問，錯誤以提示列顯示。回傳最後結果，使用者取消則為 null */
export type Act = (a: Action, quiet?: boolean) => Promise<ActionResult | null>
export const ActContext = createContext<Act>(async () => null)
export const SnapContext = createContext<Snapshot | null>(null)
export const useAct = (): Act => useContext(ActContext)

export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) {
  useEffect(() => {
    if (!onClose) return
    const h = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  // 掛在最上層，遮罩才會蓋滿整個視窗，不受所在區塊的版面限制
  return createPortal(
    <div className="backdrop">
      <div className="modal" role="dialog" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>, document.body)
}

/** 點一下就能改的文字 */
export function Editable({ value, placeholder, onSave, double, className }: { value: string; placeholder?: string; onSave: (v: string) => void; double?: boolean; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  if (draft === null) {
    const open = (): void => setDraft(value)
    return <span className={className} title={value} {...(double ? { onDoubleClick: open } : { onClick: open })}>{value || placeholder}</span>
  }
  const done = (save: boolean): void => { if (save && draft !== value) onSave(draft); setDraft(null) }
  return (
    <input className="edit" autoFocus value={draft} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)}
      onBlur={() => done(true)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false) }} />
  )
}
