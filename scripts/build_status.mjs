// 以 Windows 內建的 .NET Framework 編譯器產生 status line 與行程清單小程式
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
const csc = join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const build = (src, out, ...extra) => execFileSync(csc, ['-nologo', '-optimize+', '-codepage:65001', ...extra, `-out:resources\\${out}`, `native\\${src}`], { stdio: 'inherit' })
build('statusline.cs', 'pawdeck-status.exe', '-target:exe')
build('sysinfo.cs', 'pawdeck-sys.exe', '-target:winexe', '-platform:x64') // winexe：不會有主控台視窗
