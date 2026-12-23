import { useEffect, useRef, useState } from 'react'
import type { Notice, NoticeType, Snapshot } from '../../shared/types'
import { TerminalView } from './TerminalView'
import { useAct } from './ui'

export type PanelTab = 'messages' | 'ask'
export const ICON: Record<NoticeType, [string, string]> = { done: ['✅', '完成'], decision: ['🟠', '待決議'], usage: ['📊', '用量'], error: ['⚠️', '系統'], silent: ['🟣', '久無動靜'], lost: ['💤', '失聯／休眠'], crash: ['💥', '異常結束'], resource: ['🖥️', '硬體資源'] }

function Messages({ snap, visible, onJump }: { snap: Snapshot; visible: boolean; onJump: (tab: string, slot: string) => void }) {
  const [items, setItems] = useState<Notice[]>([])
  const [type, setType] = useState<NoticeType | ''>('')
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const off = window.deck.onNotices(setItems)
    void window.deck.notices().then(setItems)
    return off
  }, [])
  const shown = items.filter((n) => !type || n.type === type)
  // 面板開著時，真正看得到的訊息才標為已讀
  useEffect(() => {
    if (!visible || !list.current) return
    const io = new IntersectionObserver((es) => {
      const ids = es.filter((e) => e.isIntersecting).map((e) => (e.target as HTMLElement).dataset.unread!)
      if (ids.length) window.deck.markNotices(ids)
    }, { root: list.current, threshold: .6 })
    list.current.querySelectorAll('[data-unread]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [items, visible, type])
  return (
    <>
      <div className="msgbar">
        <select value={type} onChange={(e) => setType(e.target.value as NoticeType | '')} aria-label="依類型篩選"><option value="">全部類型</option>{Object.entries(ICON).map(([k, [i, l]]) => <option key={k} value={k}>{i} {l}</option>)}</select>
        <span className="grow" />
        <button onClick={() => window.deck.markNotices('all')} data-test="read-all">全部已讀</button>
        <button onClick={() => window.deck.clearNotices(type || undefined)}>清除{type ? '這一類' : ''}</button>
      </div>
      <div className="msgs" ref={list}>
        {shown.map((n) => {
          const live = !!n.slot && snap.tabs.some((t) => t.slots.some((s) => s.id === n.slot))
          return (
            <div key={n.id} className={`msg${n.read ? '' : ' unread'}${live ? ' live' : ''}`} data-notice={n.id} {...(n.read ? {} : { 'data-unread': n.id })}
              onClick={() => { window.deck.markNotices([n.id]); const t = snap.tabs.find((x) => x.slots.some((s) => s.id === n.slot)); if (t) onJump(t.id, n.slot!) }}>
              <span title={ICON[n.type][1]}>{ICON[n.type][0]}</span>
              <div><b>{n.source || '系統'}</b><time>{new Date(n.at).toLocaleString('zh-TW', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time><p>{n.text}</p>{n.action === 'hooks' && <button onClick={(e) => { e.stopPropagation(); dispatchEvent(new Event('open-hooks')) }}>檢查 hooks 安裝</button>}</div>
              {!n.read && <button title="標為已讀" onClick={(e) => { e.stopPropagation(); window.deck.markNotices([n.id]) }}>✓</button>}
            </div>
          )
        })}
        {!shown.length && <p className="none">沒有訊息</p>}
      </div>
    </>
  )
}

export function Panel({ snap, tab, name, avatar, onTab, onClose, onJump }: { snap: Snapshot; tab: PanelTab | null; name: string; avatar: React.ReactNode; onTab: (t: PanelTab) => void; onClose: () => void; onJump: (tab: string, slot: string) => void }) {
  const act = useAct()
  const h = snap.helper
  const running = h.generation > 0 && h.status !== 'stopped'
  if (!tab && !running) return null
  return (
    <aside className="drawer" style={tab ? undefined : { display: 'none' }} data-status={h.status} data-panel={tab ?? ''}>
      <header>
        {avatar}
        <button className={tab === 'messages' ? 'on' : ''} onClick={() => onTab('messages')}>訊息{snap.unread > 0 && <b className="count">{snap.unread > 99 ? '99+' : snap.unread}</b>}</button>
        <button className={tab === 'ask' ? 'on' : ''} onClick={() => onTab('ask')}>問{name}</button>
        <span className="grow" />
        {tab === 'ask' && <button onClick={() => void act({ type: 'startHelper' })}>新對話</button>}
        {tab === 'ask' && <button title="結束對話並關閉" onClick={() => { onClose(); void act({ type: 'stopHelper' }) }}>結束</button>}
        <button title="收合（對話保留）" onClick={onClose} data-test="panel-close">✕</button>
      </header>
      {tab === 'messages' && <Messages snap={snap} visible onJump={onJump} />}
      {running && <div className="askbox" style={tab === 'ask' ? undefined : { display: 'none' }}>
        <small>問{name}…（只讀不寫，回答附出處）</small>
        <TerminalView key={`helper:${h.generation}`} id="helper" visible={tab === 'ask'} permission={h.status === 'permission'} look={snap.settings.look} />
      </div>}
    </aside>
  )
}
