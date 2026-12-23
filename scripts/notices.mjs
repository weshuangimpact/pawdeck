// 產生 THIRD_PARTY_NOTICES.md：列出所有隨安裝檔散佈的套件與授權全文；遇到不允許或不明的授權就失敗
// 執行：node scripts/notices.mjs（加 --check 只檢查授權與檔案是否為最新）
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
const ALLOWED = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD'])
// 開發相依中會被打包進畫面程式的套件
const BUNDLED = ['react', 'react-dom', '@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-unicode11', '@xterm/addon-webgl']
function find(name, from) {
  for (let base = from; ; base = base.slice(0, base.lastIndexOf('node_modules/')).replace(/\/$/, '')) {
    const key = `${base ? `${base}/` : ''}node_modules/${name}`
    if (lock[key]) return key
    if (!base) return null
  }
}
const seen = new Set(), queue = [...Object.keys(lock[''].dependencies), ...BUNDLED].map((n) => find(n, ''))
while (queue.length) {
  const k = queue.pop()
  if (!k || seen.has(k)) continue
  seen.add(k)
  for (const n of Object.keys({ ...lock[k].dependencies, ...lock[k].optionalDependencies })) queue.push(find(n, k))
}
const bad = [], groups = new Map(), rows = []
for (const k of [...seen].sort((a, b) => (a.split('node_modules/').pop() < b.split('node_modules/').pop() ? -1 : 1))) {
  const p = JSON.parse(readFileSync(`${k}/package.json`, 'utf8')), file = readdirSync(k).find((f) => /^licen[cs]e(\.\w+)?$/i.test(f))
  if (!ALLOWED.has(p.license)) bad.push(`${p.name}@${p.version}：${JSON.stringify(p.license)}`)
  if (!file) { bad.push(`${p.name}@${p.version}：沒有授權檔`); continue }
  const repo = String(p.repository?.url ?? p.repository ?? '').replace(/^git\+/, '').replace(/^git:\/\//, 'https://').replace(/\.git$/, '').replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/, 'https://github.com/$1')
  rows.push(`| ${p.name} | ${p.version} | ${p.license} | ${repo} |`)
  const text = readFileSync(`${k}/${file}`, 'utf8').replace(/\r\n/g, '\n').trim()
  groups.set(text, [...(groups.get(text) ?? []), `${p.name} ${p.version}`])
}
if (bad.length) { console.error(`授權稽核沒過：\n${bad.join('\n')}`); process.exit(1) }
const fence = (t) => `\`\`\`text\n${t}\n\`\`\``
const out = `# 第三方聲明 / Third-Party Notices

PawDeck 以 Apache License 2.0 授權。以下是它參考或隨安裝檔散佈的第三方軟體，各自依原本的授權條款提供。
（套件清單與授權全文由 \`scripts/notices.mjs\` 從正式相依樹產生。）

## 參考的專案

- **ittop**（https://github.com/pottz91/ittop ，MIT，著作權屬 pottz91）
  - \`src/main/hookServer.ts\`：以 Origin 標頭拒絕瀏覽器請求
  - \`src/renderer/src/TerminalView.tsx\`：Ctrl+V 交回瀏覽器 paste 事件、尺寸為 0 時不重算版面、淺色終端機配色
- **cc-director**（https://github.com/gnarr87/cc-director ，README 標示 MIT，未附授權全文）
  - \`resources/relay.ps1\`：只參考「PowerShell relay 讀 stdin 轉送、失敗時安靜結束」的做法，未複製程式碼

ittop 的授權全文：

${fence(readFileSync('scripts/licenses/ittop.txt', 'utf8').replace(/\r\n/g, '\n').trim())}

## Electron 與 Chromium

PawDeck 以 Electron ${lock['node_modules/electron'].version} 執行。Electron（MIT）與它內含的 Chromium、Node.js、FFmpeg（LGPL-2.1，以獨立的 \`ffmpeg.dll\` 動態連結）等元件的完整授權聲明，在安裝資料夾的 \`LICENSE.electron.txt\` 與 \`LICENSES.chromium.html\`。
安裝程式由 electron-builder（MIT）以 NSIS（zlib/libpng 授權）產生。

## npm 套件

| 套件 | 版本 | 授權 | 來源 |
|---|---|---|---|
${rows.join('\n')}

node-pty 另外附有 winpty（MIT，Ryan Prichard）與 Windows Terminal 的 ConPTY／OpenConsole（MIT，Microsoft Corporation）。

## 授權全文

${[...groups].map(([t, names]) => `### ${names.join('、')}\n\n${fence(t)}`).join('\n\n')}

### winpty（隨 node-pty 散佈）

${fence(readFileSync('node_modules/node-pty/deps/winpty/LICENSE', 'utf8').replace(/\r\n/g, '\n').trim())}

### Windows Terminal ConPTY／OpenConsole（隨 node-pty 散佈）

${fence(readFileSync('scripts/licenses/windows-terminal.txt', 'utf8').replace(/\r\n/g, '\n').trim())}
`
if (process.argv.includes('--check')) {
  if (!existsSync('THIRD_PARTY_NOTICES.md') || readFileSync('THIRD_PARTY_NOTICES.md', 'utf8').replace(/\r\n/g, '\n') !== out) { console.error('THIRD_PARTY_NOTICES.md 不是最新的，請執行 node scripts/notices.mjs'); process.exit(1) }
} else writeFileSync('THIRD_PARTY_NOTICES.md', out)
console.log(`授權稽核通過：${rows.length} 個套件，${[...new Set(rows.map((r) => r.split(' | ')[2]))].sort().join('、')}`)
