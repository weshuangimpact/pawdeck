import { useEffect, useState } from 'react'
import { baseName, composeCommand, isClaudeCommand, safeFolderName } from '../../shared/layout'
import { COLORS, type Settings } from '../../shared/types'
import { CapacityHint } from './Resources'
import { MODELS, PermissionSelect } from './SettingsMore'
import { Modal, useAct } from './ui'

const PRESETS = [['claude', 'claude'], ['claude --continue', 'claude --continue'], ['', '只開 PowerShell']] as const

/** 沒給 slot 時開在新分頁 */
export function NewAgent({ slot, index, settings, start = 'new', onClose, onDone }: { slot?: string; index: number; settings: Settings; start?: 'new' | 'existing'; onClose: () => void; onDone?: (slot: string) => void }) {
  const act = useAct()
  const [mode, setMode] = useState<'new' | 'existing'>(start)
  const [task, setTask] = useState('')
  const [cwd, setCwd] = useState('')
  const [note, setNote] = useState<string | null>(null)
  const [color, setColor] = useState(index % COLORS.length)
  const preset = PRESETS.some(([v]) => v === settings.defaultCommand)
  const [choice, setChoice] = useState(preset ? settings.defaultCommand : 'custom')
  const [custom, setCustom] = useState(preset ? '' : settings.defaultCommand)
  const [model, setModel] = useState(settings.model)
  const [permission, setPermission] = useState(settings.permission)
  const [folders, setFolders] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [exists, setExists] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { void window.deck.listFolders().then(setFolders) }, [])

  const root = settings.workRoot.replace(/[\\/]+$/, '')
  const folder = safeFolderName(task)
  const shownNote = note ?? (mode === 'new' ? task : cwd ? baseName(cwd) : '')
  const useExisting = (p: string): void => { setMode('existing'); setCwd(p); setError(''); setExists('') }

  const base = choice === 'custom' ? custom : choice
  const command = composeCommand(base, model, permission)

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError('')
    const r = await act({
      ...(slot ? { type: 'createAgent' as const, slot } : { type: 'openAgent' as const }), ...(mode === 'new' ? { newTask: task } : {}),
      agent: { note: shownNote, color, cwd, command, email: true }
    }, true)
    setBusy(false)
    if (!r) return
    if ('error' in r) { setError(r.error); setExists(r.exists ?? '') } else { onClose(); if ('ok' in r && r.id) onDone?.(r.id) }
  }

  return (
    <Modal title="新增 agent" onClose={onClose}>
      <div className="seg">
        <button className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>新任務</button>
        <button className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>既有資料夾</button>
      </div>
      {mode === 'new' ? (
        <label>任務名稱
          <input autoFocus value={task} onChange={(e) => { setTask(e.target.value); setError(''); setExists('') }} placeholder="例：智慧創新大賞－影片" data-test="task" />
          <small>{folder ? `會建立 ${root}\\${folder}` : `會在 ${root || '（尚未設定工作根目錄）'} 下建立同名資料夾`}</small>
        </label>
      ) : (
        <div className="field">工作資料夾
          <div className="row">
            <input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="從下方挑選，或瀏覽其他位置" data-test="cwd" />
            <button onClick={() => void window.deck.pickFolder(cwd || root).then((p) => p && setCwd(p))}>瀏覽…</button>
          </div>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`搜尋 ${root} 下的資料夾`} />
          <div className="folders">
            {folders.filter((f) => f.toLowerCase().includes(query.toLowerCase())).map((f) => (
              <button key={f} className={cwd === `${root}\\${f}` ? 'on' : ''} onClick={() => setCwd(`${root}\\${f}`)}>{f}</button>
            ))}
            {!folders.length && <small>工作根目錄下沒有子資料夾</small>}
          </div>
        </div>
      )}
      <label>備註名稱<input value={shownNote} onChange={(e) => setNote(e.target.value)} data-test="note" /></label>
      <div className="field">顏色<Swatches value={color} onPick={setColor} /></div>
      <label>啟動指令
        <select value={choice} onChange={(e) => setChoice(e.target.value)} data-test="command">
          {PRESETS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
          <option value="custom">自訂…</option>
        </select>
      </label>
      {choice === 'custom' && <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="例：claude --model opus" data-test="custom" />}
      {isClaudeCommand(base) && <>
        <label>模型<select value={model} onChange={(e) => setModel(e.target.value)}>{MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
        <div className="field">權限模式<PermissionSelect value={permission} onChange={setPermission} /></div>
        <small>實際指令：{command}</small>
      </>}
      {error && <p className="error">{error} {exists && <button onClick={() => useExisting(exists)}>改用這個資料夾</button>}</p>}
      <CapacityHint />
      <div className="actions">
        <button onClick={onClose}>取消</button>
        <button className="primary" disabled={busy || (mode === 'new' ? !folder : !cwd.trim())} onClick={() => void submit()} data-test="create">建立並啟動</button>
      </div>
    </Modal>
  )
}

export function Swatches({ value, onPick }: { value: number; onPick: (n: number) => void }) {
  return <div className="swatches">{COLORS.map((c, i) => <button key={c} aria-label={`顏色 ${i + 1}`} className={i === value ? 'on' : ''} style={{ background: c }} onClick={() => onPick(i)} />)}</div>
}
