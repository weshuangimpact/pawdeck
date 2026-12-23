import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebglAddon } from '@xterm/addon-webgl'
import { Terminal, type ITheme } from '@xterm/xterm'
import { useEffect, useRef } from 'react'
import { listen } from './ptyBus'

import { matchShortcut, type ShortcutMap } from '../../shared/keys'
import type { Settings } from '../../shared/types'

const DARK: ITheme = { background: '#14171c', foreground: '#dfe3ea', cursor: '#dfe3ea', selectionBackground: '#3b5b8f' }
const LIGHT: ITheme = { background: '#ffffff', foreground: '#1f2328', cursor: '#1f2328', cursorAccent: '#ffffff', selectionBackground: '#b6d3ff', black: '#24292f', red: '#cf222e', green: '#116329', yellow: '#7d5600', blue: '#0969da', magenta: '#8250df', cyan: '#1b7c83', white: '#6e7781', brightBlack: '#57606a', brightRed: '#a40e26', brightGreen: '#1a7f37', brightYellow: '#633c01', brightBlue: '#218bff', brightMagenta: '#a475f9', brightCyan: '#3192aa', brightWhite: '#424a53' }
export const isLight = (theme: Settings['look']['theme']): boolean => theme === 'light' || (theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches)
const fonts = (f: string): string => `'${f.replace(/['\\]/g, '')}', 'Cascadia Mono', Consolas, 'Microsoft JhengHei', monospace`
/** 目前的快捷鍵，由 App 更新 */
export const shortcuts: { map: ShortcutMap | null } = { map: null }

export const terminals = new Map<string, Terminal>()
// 自動測試讀取畫面內容用，不含任何控制能力以外的資訊
;(window as unknown as { __terminals: typeof terminals }).__terminals = terminals

const PROMPT = /❯\s*\d+\.|Esc to cancel|Enter to select|\(y\/n\)/i

function screenText(t: Terminal): string {
  const b = t.buffer.active
  const out: string[] = []
  for (let i = b.baseY; i < b.baseY + t.rows; i++) out.push(b.getLine(i)?.translateToString(true) ?? '')
  return out.join('\n')
}

const isAppKey = (e: KeyboardEvent): boolean => !!shortcuts.map && !!matchShortcut(shortcuts.map, e)

export function TerminalView({ id, visible, permission, look }: { id: string; visible: boolean; permission: boolean; look: Settings['look'] }) {
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const fitRef = useRef<() => void>(() => {})
  const permRef = useRef(permission)
  permRef.current = permission

  useEffect(() => {
    const el = host.current!
    const t = new Terminal({
      cols: 120, rows: 30, scrollback: 10000, allowProposedApi: true, cursorBlink: true,
      fontFamily: fonts(look.font), fontSize: look.fontSize, minimumContrastRatio: 3,
      windowsPty: { backend: 'conpty', buildNumber: 26100 },
      theme: isLight(look.theme) ? LIGHT : DARK
    })
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.loadAddon(new Unicode11Addon())
    t.unicode.activeVersion = '11'
    t.open(el)
    term.current = t
    terminals.set(id, t)

    let want = { cols: t.cols, rows: t.rows }
    let replaying = false
    let last = -1
    let dead = false
    let check: ReturnType<typeof setTimeout> | undefined
    const input = t.onData((d) => {
      if (replaying) return
      window.deck.input(id, d)
      if (permRef.current) {
        clearTimeout(check)
        check = setTimeout(() => { if (permRef.current && !PROMPT.test(screenText(t))) window.deck.promptGone(id) }, 900)
      }
    })
    const stop = listen(id, (data, seq) => {
      if (last < 0 || seq <= last) return
      last = seq
      t.write(data, () => window.deck.ack(id, data.length))
    })
    void window.deck.attach(id).then((r) => {
      if (dead) return
      replaying = !r.fresh // 重播舊輸出時，不可把終端機查詢的回覆再送給程式
      last = r.seq
      t.write(r.data, () => { replaying = false })
      window.deck.resize(id, want.cols, want.rows)
    })

    const copy = (): boolean => {
      if (!t.hasSelection()) return false
      window.deck.writeClipboard(t.getSelection())
      t.clearSelection()
      return true
    }
    t.attachCustomKeyEventHandler((e) => {
      if (e.isComposing || e.keyCode === 229) return true // 輸入法組字中
      if (isAppKey(e)) return false
      const key = e.key.toLowerCase()
      if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey) {
        if (e.type === 'keydown') t.input('\x1b\r')
        e.preventDefault()
        return false
      }
      if (e.ctrlKey && !e.altKey && key === 'c' && t.hasSelection()) {
        if (e.type === 'keydown') copy()
        e.preventDefault()
        return false
      }
      // 交給瀏覽器的 paste 事件，xterm 會處理 bracketed paste（做法參考 ittop，MIT）
      if (e.ctrlKey && !e.altKey && key === 'v') return false
      return true
    })
    const onContext = (e: MouseEvent): void => {
      e.preventDefault()
      if (copy()) return
      void window.deck.readClipboard().then((s) => { if (s) t.paste(s); t.focus() })
    }
    const onDragOver = (e: DragEvent): void => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } }
    const onDrop = (e: DragEvent): void => {
      const files = [...(e.dataTransfer?.files ?? [])]
      if (!files.length) return
      e.preventDefault()
      e.stopPropagation()
      const paths = files.map((f) => window.deck.pathForFile(f)).filter(Boolean).map((p) => (/[\s&()']/.test(p) ? `"${p}"` : p))
      if (paths.length) { t.paste(paths.join(' ')); t.focus() }
    }
    el.addEventListener('contextmenu', onContext, true)
    el.addEventListener('dragover', onDragOver)
    el.addEventListener('drop', onDrop)

    // 尺寸變更排在先前的輸出之後才套用
    const offResized = window.deck.onPtyResized((i, cols, rows) => { if (i === id) t.write('', () => { if (!dead) t.resize(cols, rows) }) })
    let timer: ReturnType<typeof setTimeout> | undefined
    fitRef.current = () => {
      if (!el.clientWidth || !el.clientHeight) return // 隱藏中不可縮成 0
      const d = fit.proposeDimensions()
      if (!d || !Number.isFinite(d.cols) || (d.cols === want.cols && d.rows === want.rows)) return
      want = { cols: Math.max(2, d.cols), rows: Math.max(1, d.rows) }
      window.deck.resize(id, want.cols, want.rows)
    }
    const ro = new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => fitRef.current(), 80) })
    ro.observe(el)
    return () => {
      dead = true
      clearTimeout(timer)
      clearTimeout(check)
      ro.disconnect()
      stop()
      offResized()
      input.dispose()
      el.removeEventListener('contextmenu', onContext, true)
      el.removeEventListener('dragover', onDragOver)
      el.removeEventListener('drop', onDrop)
      if (terminals.get(id) === t) terminals.delete(id)
      t.dispose()
      term.current = null
    }
  }, [id])

  useEffect(() => {
    const t = term.current
    if (!t) return
    const apply = (): void => { t.options.theme = isLight(look.theme) ? LIGHT : DARK }
    apply()
    t.options.fontFamily = fonts(look.font)
    t.options.fontSize = look.fontSize
    const raf = requestAnimationFrame(() => fitRef.current())
    const mq = matchMedia('(prefers-color-scheme: light)')
    mq.addEventListener('change', apply)
    return () => { cancelAnimationFrame(raf); mq.removeEventListener('change', apply) }
  }, [look.theme, look.font, look.fontSize, id])

  // WebGL context 數量有限，只給看得到的終端機；失敗或遺失時 xterm 自動退回 DOM
  useEffect(() => {
    const t = term.current
    if (!t || !visible) return
    let gl: WebglAddon | null = null
    const raf = requestAnimationFrame(() => {
      fitRef.current()
      try {
        gl = new WebglAddon()
        gl.onContextLoss(() => { gl?.dispose(); gl = null })
        t.loadAddon(gl)
      } catch { gl = null }
    })
    return () => { cancelAnimationFrame(raf); if (term.current) gl?.dispose() }
  }, [visible, id])

  return <div className="term" ref={host} />
}
