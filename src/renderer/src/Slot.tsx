import { useState } from 'react'
import { baseName, formatDuration, shortPath } from '../../shared/layout'
import { COLORS, STATUS_TEXT, type Settings, type QuickCommand, type SlotConfig, type SlotRuntime } from '../../shared/types'
import { NewAgent, Swatches } from './NewAgent'
import { QuickEditor } from './Quick'
import { SlotResource } from './Resources'
import { terminals, TerminalView } from './TerminalView'
import { Editable, Modal, useAct, useNow } from './ui'

interface Props {
  slot: SlotConfig; index: number; rt: SlotRuntime; settings: Settings
  visible: boolean; zoomed: boolean; hidden: boolean; flash: boolean; onZoom: () => void
}

export function Slot({ slot, index, rt, settings, visible, zoomed, hidden, flash, onZoom }: Props) {
  const act = useAct()
  const [adding, setAdding] = useState(false)
  const [quick, setQuick] = useState<'menu' | 'edit' | null>(null)
  const [palette, setPalette] = useState(false)
  const now = useNow(visible && (rt.status === 'working' || rt.status === 'silent'))
  const a = slot.agent
  const style = hidden ? { display: 'none' } : undefined

  if (!a) {
    return (
      <section className="slot empty" style={style} data-slot={slot.id}>
        <button className="add" onClick={() => setAdding(true)}>＋ 新增 agent</button>
        {adding && <NewAgent slot={slot.id} index={index} settings={settings} onClose={() => setAdding(false)} />}
      </section>
    )
  }
  const color = COLORS[a.color] ?? COLORS[0]
  const extra = rt.status === 'working' && rt.turnStart ? ` ${formatDuration(now - rt.turnStart)}`
    : rt.status === 'silent' ? ` ${formatDuration(now - rt.lastActivity)}`
    : rt.status === 'waiting' && rt.lastTurnMs !== null ? `（本輪 ${formatDuration(rt.lastTurnMs)}）` : ''
  const pick = async (): Promise<void> => {
    const p = await window.deck.pickFolder(a.cwd)
    if (!p || p === a.cwd) return
    const r = await act({ type: 'updateAgent', slot: slot.id, patch: { cwd: p } })
    if (r && 'ok' in r && r.ok && rt.alive) await act({ type: 'startSlot', slot: slot.id })
  }
  const send = (q: QuickCommand): void => {
    setQuick(null)
    const t = terminals.get(slot.id)
    if (!t) return
    t.paste(q.text)
    t.focus()
    // 等程式收完貼上的內容再按 Enter，否則會被當成貼上的一部分
    if (q.enter) setTimeout(() => window.deck.input(slot.id, '\r'), 250)
  }
  return (
    <section className={`slot st-${rt.status}${flash ? ' flash' : ''}`} style={{ ...style, borderColor: color }} data-slot={slot.id} data-status={rt.status}>
      <header onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('button,input')) onZoom() }}>
        <button className="tag" style={{ background: color }} title="更換顏色" onClick={() => setPalette(!palette)} />
        {palette && <div className="palette"><Swatches value={a.color} onPick={(n) => { setPalette(false); void act({ type: 'updateAgent', slot: slot.id, patch: { color: n } }) }} /></div>}
        <Editable className="note" value={a.note} placeholder="（點此填備註）" onSave={(v) => void act({ type: 'updateAgent', slot: slot.id, patch: { note: v.trim() } })} />
        <span className="path" title={a.cwd}>{shortPath(a.cwd)}</span>
        <span className="status"><i className="lamp" />{STATUS_TEXT[rt.status]}{extra}</span>
        {rt.alive && <SlotResource id={slot.id} />}
        {rt.lost > 0 && <span className="warnmark" data-test="lost" title={`遺失 ${rt.lost} 個事件，狀態可能不準`}>⚠ 遺失 {rt.lost}</span>}
        {rt.hookless && <button className="login" data-test="hookless" title="claude 已啟動，但沒有收到任何 hook 事件" onClick={() => dispatchEvent(new Event('open-hooks'))}>hooks 沒接上，檢查安裝</button>}
        {rt.needLogin && <button className="login" onClick={() => void act({ type: 'loginSlot', slot: slot.id })}>尚未登入，按此登入</button>}
        <button title="快速指令" data-test="quick" onClick={() => setQuick(quick ? null : 'menu')}>⚡</button>
        <button title={a.email ? '這格會寄 Email（點此關閉）' : '這格不寄 Email（點此開啟）'} className={a.email ? '' : 'off'} onClick={() => void act({ type: 'updateAgent', slot: slot.id, patch: { email: !a.email } })}>✉</button>
        <button title="更換資料夾" onClick={() => void pick()}>📁</button>
        <button title={rt.alive ? '重新啟動' : '啟動'} onClick={() => void act({ type: 'startSlot', slot: slot.id })}>{rt.alive ? '↻' : '▶'}</button>
        <button title={zoomed ? '還原' : '放大成單格'} onClick={onZoom}>{zoomed ? '🗗' : '🗖'}</button>
        <button title="關閉這格" onClick={() => void act({ type: 'closeSlot', slot: slot.id })}>✕</button>
      </header>
      {quick === 'menu' && <div className="menuwrap" onClick={() => setQuick(null)} />}
      {quick === 'menu' && <div className="menu quickmenu">
        {[...(a.quick ?? []), ...settings.quick].map((q) => <button key={q.id} title={q.text} disabled={!rt.alive} onClick={() => send(q)}>{q.name}</button>)}
        <button onClick={() => setQuick('edit')}>設定這一格專用的指令…</button>
        <label className="menurow">久無動靜提醒<select value={a.silentMin ?? ''} data-test="slot-silent" onChange={(e) => void act({ type: 'updateAgent', slot: slot.id, patch: { silentMin: e.target.value === '' ? undefined : Number(e.target.value) } })}><option value="">用全域設定</option><option value="0">關閉</option>{[...new Set([5, 10, 20, 30, 60, 120, ...(a.silentMin ? [a.silentMin] : [])])].map((n) => <option key={n} value={n}>{n} 分鐘</option>)}</select></label>
      </div>}
      {quick === 'edit' && <Modal title={`「${a.note || baseName(a.cwd)}」專用的快速指令`} onClose={() => setQuick(null)}><QuickEditor value={a.quick ?? []} onSave={(v) => { void act({ type: 'updateAgent', slot: slot.id, patch: { quick: v } }); setQuick(null) }} /></Modal>}
      {rt.generation > 0
        ? <TerminalView key={`${slot.id}:${rt.generation}`} id={slot.id} visible={visible && !hidden} permission={rt.status === 'permission'} look={settings.look} />
        : <div className="resume">
            <button className="primary" onClick={() => void act({ type: 'continueSlot', slot: slot.id })}>以 --continue 續接</button>
            <button onClick={() => void act({ type: 'startSlot', slot: slot.id })}>重新開始</button>
            <small>{a.command || 'PowerShell'}</small>
          </div>}
    </section>
  )
}
