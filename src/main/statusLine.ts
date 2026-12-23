import { existsSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { ANY_MARK } from './legacy'

const EXE = new RegExp(`${ANY_MARK}-status\\.exe`, 'i')
const TEE = new RegExp(`^'[^\\n]*${ANY_MARK}-status\\.exe' --tee \\| \\{\\n([\\s\\S]*)\\n\\}$`, 'i')
const WRAP = new RegExp(`${ANY_MARK}-status\\.exe' --wrap ([A-Za-z0-9+/=]+)$`, 'i')

/** 目前版本的 status line（不含改名前的） */
export const isCurrentStatus = (command: unknown): boolean => typeof command === 'string' && /pawdeck-status\.exe/i.test(command.split('\n')[0])

/** Claude Code 在 Windows 上：有 Git Bash 就用它執行 status line，否則用 PowerShell */
export function hasGitBash(env = process.env): boolean {
  const found = [env.CLAUDE_CODE_GIT_BASH_PATH, ...[env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].map((d) => d && join(d, 'Git', 'bin', 'bash.exe')),
    ...(env.PATH ?? env.Path ?? '').split(delimiter).filter((d) => existsSync(join(d, 'git.exe'))).flatMap((d) => [join(dirname(d), 'bin', 'bash.exe'), join(dirname(dirname(d)), 'bin', 'bash.exe')])]
  return found.some((p) => p && existsSync(p))
}

/** 產生 status line 指令。有原指令時包起來，stripStatus 可還原成原文 */
export function statusCommand(exe: string, original: string | null, bash: boolean): string {
  const p = exe.replace(/\\/g, '/')
  if (bash) {
    const q = `'${p.replace(/'/g, `'\\''`)}'`
    return original === null ? q : `${q} --tee | {\n${original}\n}`
  }
  const q = `& '${p.replace(/'/g, "''")}'`
  return original === null ? q : `${q} --wrap ${Buffer.from(original, 'utf8').toString('base64')}`
}

/** 改名前的也認得。回傳 undefined＝不是 PawDeck 的；null＝原本沒有；字串＝原指令 */
export function stripStatus(command: unknown): string | null | undefined {
  if (typeof command !== 'string' || !EXE.test(command.split('\n')[0])) return undefined
  const tee = TEE.exec(command)
  if (tee) return tee[1]
  const wrap = WRAP.exec(command)
  return wrap ? Buffer.from(wrap[1], 'base64').toString('utf8') : null
}
