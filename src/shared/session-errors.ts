import type { MolyEvent } from './types'

// A session keeps the error it last stopped with until its next turn starts, so the error card
// survives the restart that opening the session does. A restart the user asks for clears it with a
// null error. Main and the renderer both apply this.
export function sessionErrorsAfter(
  errors: Record<string, string>,
  event: Extract<MolyEvent, { type: 'session-status' }>
): Record<string, string> {
  const next = { ...errors }
  if (typeof event.error === 'string') next[event.sessionId] = event.error
  else if (event.error === null || event.status === 'running') delete next[event.sessionId]
  return next
}
