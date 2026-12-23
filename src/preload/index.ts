import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { PetDraft } from '../shared/petTemplate'
import type { ResourceSnapshot } from '../shared/resources'
import type { Action, ActionResult, Notice, NoticeType, Snapshot } from '../shared/types'

const on = <A extends unknown[]>(channel: string, cb: (...args: A) => void): (() => void) => {
  const h = (_e: unknown, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, h)
  return () => { ipcRenderer.removeListener(channel, h) }
}

const api = {
  snapshot: (): Promise<Snapshot> => ipcRenderer.invoke('snapshot'),
  onSnapshot: (cb: (s: Snapshot) => void) => on('snapshot', cb),
  action: (a: Action): Promise<ActionResult> => ipcRenderer.invoke('action', a),
  onPtyData: (cb: (id: string, data: string, seq: number) => void) => on('pty:data', cb),
  onPtyResized: (cb: (id: string, cols: number, rows: number) => void) => on('pty:resized', cb),
  attach: (id: string): Promise<{ data: string; seq: number; fresh: boolean }> => ipcRenderer.invoke('pty:attach', id),
  input: (id: string, data: string): void => ipcRenderer.send('pty:input', id, data),
  resize: (id: string, cols: number, rows: number): void => ipcRenderer.send('pty:resize', id, cols, rows),
  ack: (id: string, n: number): void => ipcRenderer.send('pty:ack', id, n),
  promptGone: (id: string): void => ipcRenderer.send('pty:promptGone', id),
  readClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),
  writeClipboard: (t: string): void => ipcRenderer.send('clipboard:write', t),
  pickFolder: (start?: string): Promise<string | null> => ipcRenderer.invoke('pickFolder', start),
  listFolders: (): Promise<string[]> => ipcRenderer.invoke('listFolders'),
  loadPet: () => ipcRenderer.invoke('pet:load'),
  listPets: (): Promise<PetDraft[]> => ipcRenderer.invoke('pet:list'),
  generatePet: (o: { what: string; name: string; image: string | null; fresh?: boolean }): Promise<{ draft?: PetDraft; error?: string }> => ipcRenderer.invoke('pet:generate', o),
  applyPet: (id: string): Promise<ActionResult> => ipcRenderer.invoke('pet:apply', id),
  removePet: (id: string): Promise<void> => ipcRenderer.invoke('pet:remove', id),
  openPets: (): void => ipcRenderer.send('openPets'),
  resources: (): Promise<ResourceSnapshot> => ipcRenderer.invoke('resources'),
  onResources: (cb: (r: ResourceSnapshot) => void) => on('resources', cb),
  onVisible: (cb: (v: boolean) => void) => on('visible', cb),
  notices: (): Promise<Notice[]> => ipcRenderer.invoke('notices'),
  onNotices: (cb: (n: Notice[]) => void) => on('notices', cb),
  markNotices: (ids: string[] | 'all'): void => ipcRenderer.send('notices:mark', ids),
  clearNotices: (type?: NoticeType): void => ipcRenderer.send('notices:clear', type),
  onJump: (cb: (tab: string, slot: string) => void) => on('jump', cb),
  openFolder: (which: 'data' | 'logs'): void => ipcRenderer.send('openFolder', which),
  exportBackup: (to?: string): Promise<{ path?: string; error?: string } | null> => ipcRenderer.invoke('backup:export', to),
  importBackup: (from?: string): Promise<{ path?: string; error?: string; needPassword?: boolean } | null> => ipcRenderer.invoke('backup:import', from),
  openActivity: (): void => ipcRenderer.send('openActivity'),
  badge: (url: string | null, count: number): void => ipcRenderer.send('badge', url, count),
  pathForFile: (f: File): string => webUtils.getPathForFile(f)
}
export type Api = typeof api
contextBridge.exposeInMainWorld('deck', api)
