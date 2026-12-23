import { useState } from 'react'
import type { QuickCommand } from '../../shared/types'

export function QuickEditor({ value, onSave }: { value: QuickCommand[]; onSave: (q: QuickCommand[]) => void }) {
  const [rows, setRows] = useState(value)
  const [saved, setSaved] = useState(true)
  const edit = (i: number, p: Partial<QuickCommand>): void => { setSaved(false); setRows(rows.map((r, n) => (n === i ? { ...r, ...p } : r))) }
  return (
    <div className="quick">
      {rows.map((r, i) => (
        <div key={r.id} className="quickrow">
          <span className="row"><input value={r.name} placeholder="名稱" onChange={(e) => edit(i, { name: e.target.value })} data-test="quick-name" /><button onClick={() => { setSaved(false); setRows(rows.filter((_, n) => n !== i)) }}>刪除</button></span>
          <textarea rows={2} value={r.text} placeholder="要送出的文字" onChange={(e) => edit(i, { text: e.target.value })} data-test="quick-text" />
          <label className="check"><input type="checkbox" checked={r.enter} onChange={(e) => edit(i, { enter: e.target.checked })} />送出後自動按 Enter</label>
        </div>
      ))}
      <div className="actions left">
        <button onClick={() => { setSaved(false); setRows([...rows, { id: crypto.randomUUID().slice(0, 8), name: '', text: '', enter: true }]) }} data-test="quick-add">＋ 新增指令</button>
        <button className="primary" disabled={saved} onClick={() => { onSave(rows.filter((r) => r.name.trim() && r.text)); setSaved(true) }} data-test="quick-save">儲存</button>
      </div>
    </div>
  )
}
