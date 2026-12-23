/** 小幫手專用的唯讀 MCP 伺服器（stdio）。只有讀取功能，且只能讀允許的資料夾。 */
import { readdirSync, realpathSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { officeText } from './office'

const roots = (JSON.parse(process.env.PAWDECK_READ_ROOTS ?? '[]') as string[]).flatMap((r) => { try { return [realpathSync.native(r)] } catch { return [] } })
const LIMIT = 60_000

function check(path: unknown): string {
  if (typeof path !== 'string') throw new Error('缺少 path')
  const p = realpathSync.native(path)
  const low = p.toLowerCase()
  if (!roots.some((r) => low === r.toLowerCase() || low.startsWith(r.toLowerCase().replace(/[\\/]+$/, '') + sep))) throw new Error('不在允許讀取的資料夾內')
  return p
}
const stamp = (t: number): string => new Date(t).toLocaleString('zh-TW', { hour12: false })
const pathArg = { type: 'object', properties: { path: { type: 'string', description: '完整路徑' }, offset: { type: 'number', description: '從第幾個字開始（內容很長時分段讀）' } }, required: ['path'] }
const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const tools = [
  { name: 'read_office', description: '讀取 docx、xlsx、pptx 的文字內容與檔案修改日期（唯讀，不產生任何檔案）', inputSchema: pathArg, annotations: readOnly },
  { name: 'file_info', description: '查檔案的修改日期與大小；給資料夾時列出其中所有項目的修改日期。比較哪份最新時使用', inputSchema: pathArg, annotations: readOnly }
]

function call(name: string, args: Record<string, unknown>): string {
  const p = check(args.path)
  const st = statSync(p)
  if (name === 'read_office') {
    const text = officeText(p)
    const from = Math.max(0, Number(args.offset) || 0)
    const more = from + LIMIT < text.length ? `\n\n（還有內容，請用 offset=${from + LIMIT} 續讀）` : ''
    return `檔案：${p}\n修改日期：${stamp(st.mtimeMs)}\n\n${text.slice(from, from + LIMIT)}${more}`
  }
  if (name !== 'file_info') throw new Error(`沒有這個工具：${name}`)
  if (!st.isDirectory()) return `${p}\n修改日期：${stamp(st.mtimeMs)}\n大小：${st.size} bytes`
  return readdirSync(p, { withFileTypes: true }).slice(0, 500).map((e) => {
    try { return `${stamp(statSync(join(p, e.name)).mtimeMs)}　${e.isDirectory() ? '[資料夾] ' : ''}${e.name}` } catch { return e.name }
  }).join('\n')
}

interface Rpc { id?: number | string; method?: string; params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string } }
createInterface({ input: process.stdin }).on('line', (line) => {
  let m: Rpc
  try { m = JSON.parse(line) as Rpc } catch { return }
  if (m.id === undefined) return
  const reply = (body: object): void => { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, ...body }) + '\n') }
  if (m.method === 'initialize') reply({ result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'pawdeck', version: '1.0.0' } } })
  else if (m.method === 'tools/list') reply({ result: { tools } })
  else if (m.method === 'ping') reply({ result: {} })
  else if (m.method === 'tools/call') {
    try { reply({ result: { content: [{ type: 'text', text: call(m.params?.name ?? '', m.params?.arguments ?? {}) }] } }) }
    catch (e) { reply({ result: { isError: true, content: [{ type: 'text', text: `無法讀取：${(e as Error).message}` }] } }) }
  } else reply({ error: { code: -32601, message: 'Method not found' } })
}).on('close', () => process.exit(0))
