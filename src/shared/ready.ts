import type { Settings, Snapshot } from './types'

export type StepState = 'done' | 'checking' | 'need'
export interface Steps { account: StepState; root: StepState; hooks: StepState; mail: StepState }

export type MailState = 'skipped' | 'none' | 'password' | 'untested' | 'ok'
/** 關閉 Email 通知就代表不需要 Email */
export function mailState(s: Settings, hasPassword: boolean): MailState {
  if (!s.emailEnabled) return 'skipped'
  if (!s.smtp.host.trim() || !s.smtp.to.trim()) return 'none'
  if (s.smtp.user.trim() && !hasPassword) return 'password'
  return s.mailOkAt ? 'ok' : 'untested'
}

type Need = Pick<Snapshot, 'settings' | 'hasSmtpPassword' | 'hooks' | 'auth'>
export function steps(s: Need): Steps {
  const mail = mailState(s.settings, s.hasSmtpPassword)
  return {
    account: s.auth.loggedIn ? 'done' : s.auth.checked || s.auth.error ? 'need' : 'checking',
    root: s.settings.workRoot ? 'done' : 'need',
    hooks: s.hooks.installed ? 'done' : 'need',
    mail: mail === 'ok' || mail === 'skipped' ? 'done' : 'need'
  }
}
/** 還在查詢登入狀態不算未完成 */
export const needsHome = (s: Need & Pick<Snapshot, 'tabs'>): boolean => !s.tabs.length || Object.values(steps(s)).includes('need')
