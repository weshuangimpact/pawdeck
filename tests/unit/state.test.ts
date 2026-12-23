import { describe, expect, it } from 'vitest'
import { applyHook, newMachine, promptDismissed, type HookPayload } from '../../src/main/stateMachine'

const run = () => {
  const m = newMachine('idle'); m.alive = true
  let t = 1000
  const h = (hook_event_name: string, extra: Partial<HookPayload> = {}, at = (t += 1000)) => applyHook(m, { hook_event_name, session_id: 'A', ...extra }, at)
  return { m, h }
}

describe('狀態機', () => {
  it('一般流程', () => {
    const { m, h } = run()
    h('SessionStart', { source: 'startup' }); expect(m.status).toBe('idle')
    h('UserPromptSubmit'); expect(m.status).toBe('working'); expect(m.turnStart).toBe(3000)
    expect(h('Notification', { notification_type: 'permission_prompt' })[0].type).toBe('attention'); expect(m.status).toBe('permission')
    h('PostToolUse'); expect(m.status).toBe('working')
    const [e] = h('Stop', { last_assistant_message: 'x' })
    expect(e).toMatchObject({ type: 'turnEnd', start: 3000, end: 6000 }); expect(m.status).toBe('waiting'); expect(m.lastTurnMs).toBe(3000)
    h('SessionEnd', { reason: 'prompt_input_exit' }); expect(m.status).toBe('ended')
  })
  it('晚到的事件不覆蓋較新的狀態，但晚到的 Stop 仍會通知', () => {
    const { m, h } = run()
    h('UserPromptSubmit'); h('Stop')
    h('PostToolUse', {}, 2500); expect(m.status).toBe('waiting')
    h('UserPromptSubmit', {}, 9000); h('PostToolUse', {}, 10000)
    expect(h('Stop', {}, 9500)).toHaveLength(1); expect(m.status).toBe('working')
  })
  it('滿意度評分、auth_success、idle_prompt 不改狀態也不通知', () => {
    const { m, h } = run()
    h('UserPromptSubmit'); h('Stop')
    for (const x of [{ notification_type: 'agent_needs_input', message: 'How is Claude doing this session?' }, { notification_type: 'auth_success' }, { notification_type: 'idle_prompt' }, { notification_type: 'agent_completed' }]) {
      expect(h('Notification', x)).toEqual([]); expect(m.status).toBe('waiting')
    }
  })
  it('背景子 agent 的 PostToolUse 不會蓋掉等待授權', () => {
    const { m, h } = run()
    h('UserPromptSubmit'); h('Notification', { notification_type: 'permission_prompt' })
    h('PostToolUse', { agent_id: 's1' }); expect(m.status).toBe('permission')
    expect(promptDismissed(m, 1)).toBe(false)
    m.inputSinceAttention = true
    expect(promptDismissed(m, 9999)).toBe(true); expect(m.status).toBe('working')
  })
  it('agent 自己開的巢狀 claude 不影響格子', () => {
    const { m, h } = run()
    h('SessionStart', { source: 'startup' }); h('UserPromptSubmit')
    h('SessionStart', { session_id: 'B', source: 'startup' }); expect(h('Stop', { session_id: 'B' })).toEqual([])
    h('SessionEnd', { session_id: 'B' }); expect(m.status).toBe('working')
  })
  it('/clear、中斷、API 錯誤', () => {
    const { m, h } = run()
    h('UserPromptSubmit'); expect(h('Interrupt')).toEqual([]); expect(m.status).toBe('waiting')
    h('UserPromptSubmit'); expect(h('StopFailure', { error: 'rate_limit' })[0].type).toBe('attention'); expect(m.status).toBe('waiting')
    h('SessionEnd', { reason: 'clear' }); expect(m.status).toBe('idle')
    h('SessionStart', { session_id: 'C', source: 'clear' }); expect(m.sessionId).toBe('C')
  })
})
