import { exec } from 'node:child_process'
import type { AuthState } from '../shared/types'
import { cleanEnv } from './ptyManager'

/** 只透過官方 `claude auth status` 取得登入狀態，不讀取憑證檔 */
export function readAuth(): Promise<AuthState> {
  return new Promise((resolve) => {
    exec('claude auth status --json', { windowsHide: true, timeout: 20000, env: cleanEnv(process.env) }, (err, stdout) => {
      try {
        const j = JSON.parse(stdout) as { loggedIn?: boolean; email?: string; subscriptionType?: string; authMethod?: string }
        resolve({ checked: true, loggedIn: !!j.loggedIn, email: j.email, plan: j.subscriptionType ?? j.authMethod })
      } catch {
        resolve({ checked: false, loggedIn: false, error: `無法執行 claude auth status${err ? `：${err.message.split('\n')[0]}` : ''}` })
      }
    })
  })
}
