// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { manualUpdates } from '../../src/renderer/src/cli-update-view'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { apply, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { saysCliTooOld } from '../../src/shared/cli-versions'
import { button, click, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const tooOld = t('errors.cliTooOld', { bin: 'codex', minimum: '0.165.0' })
const updateCli = vi.fn(async () => {})
const restartSession = vi.fn(async () => {})
const writeText = vi.fn(async () => {})

function stoppedChat(message: string, acpSessionId: string | null = 'acp-1'): HTMLDivElement {
  const state = {
    ...defaultState(),
    tasks: [taskOf('task')],
    sessions: [sessionOf('s1', { taskId: 'task', agent: 'codex', status: 'error', acpSessionId })]
  }
  act(() => useMoly.setState({ state, errors: { s1: message } }))
  return render(createElement(ChatView, { state, sessionId: 's1' })).container
}

beforeEach(() => {
  stubResizeObserver()
  useMoly.setState(useMoly.getInitialState(), true)
  vi.clearAllMocks()
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  mockMoly({
    platform: 'mac',
    updateCli,
    restartSession,
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null
  })
})

afterEach(() => vi.unstubAllGlobals())

it.each([null, 'acp-1'])('updates the outdated CLI, then starts the session again', async (acp) => {
  const container = stoppedChat(tooOld, acp)
  await click(button(container, t('cliUpdate.update')))
  expect(updateCli).toHaveBeenCalledWith('codex')
  act(() => apply({ type: 'cli-install', agent: 'codex', state: 'installing' }))
  expect(container.textContent).toContain(t('cliUpdate.updating', { agent: 'Codex' }))
  expect(container.textContent).toContain(t('cliUpdate.preparing'))
  act(() =>
    apply({ type: 'cli-install', agent: 'codex', state: 'installing', step: 'Downloading' })
  )
  expect(container.querySelector('[role=progressbar]')?.getAttribute('aria-valuetext')).toBe(
    'Downloading'
  )
  expect(container.textContent).not.toContain(t('cliUpdate.preparing'))
  expect(() => button(container, t('cliUpdate.update'))).toThrow()
  act(() =>
    apply({
      type: 'cli-install',
      agent: 'codex',
      state: 'installed',
      version: '0.180.0',
      output: '',
      folders: []
    })
  )
  expect(container.textContent).toContain(
    t('cliUpdate.updated', { agent: 'Codex', version: '0.180.0' })
  )
  await click(button(container, t('cliUpdate.startAgain')))
  expect(restartSession).toHaveBeenCalledWith('s1')
})

it('offers no Start again while the session starts and clears the error once it has', () => {
  const container = stoppedChat(tooOld)
  act(() =>
    apply({
      type: 'cli-install',
      agent: 'codex',
      state: 'installed',
      version: '0.180.0',
      output: '',
      folders: []
    })
  )
  act(() =>
    apply({
      type: 'session-activity',
      sessionId: 's1',
      activity: { startingSince: '2026-01-01T00:00:00Z' }
    })
  )
  expect(() => button(container, t('cliUpdate.startAgain'))).toThrow()
  act(() => apply({ type: 'session-status', sessionId: 's1', status: 'idle', error: null }))
  expect(useMoly.getState().errors).toEqual({})
})

it('keeps a failed update with its output, a retry and the manual way', async () => {
  const container = stoppedChat(tooOld)
  act(() =>
    apply({
      type: 'cli-install',
      agent: 'codex',
      state: 'failed',
      reason: 'EACCES',
      output: 'npm error',
      folders: []
    })
  )
  expect(container.textContent).toContain(t('cliUpdate.failed', { reason: 'EACCES' }))
  expect(container.querySelector('details pre')?.textContent).toBe('npm error')
  button(container, t('cliUpdate.manual'))
  await click(button(container, t('cliUpdate.retry')))
  expect(updateCli).toHaveBeenCalledWith('codex')
})

it('shows the manual commands on request, copies one and starts the session again', async () => {
  const container = stoppedChat(tooOld)
  const command = 'npm install -g @openai/codex@latest'
  expect(container.textContent).not.toContain(command)
  await click(button(container, t('cliUpdate.manual')))
  await click(button(container, t('cliUpdate.copyCommand', { command })))
  expect(writeText).toHaveBeenCalledWith(command)
  expect(container.textContent).toContain(t('header.copied'))
  await click(button(container, t('cliUpdate.startAgain')))
  expect(restartSession).toHaveBeenCalledWith('s1')
})

it('offers no update for another failure or another program', () => {
  expect(() => button(stoppedChat('Not signed in'), t('cliUpdate.update'))).toThrow()
  expect(saysCliTooOld('codex', t('errors.cliTooOld', { bin: 'gh', minimum: '2.40.0' }))).toBe(
    false
  )
})

it('lists only the package managers of the platform', () => {
  const commands = (...args: Parameters<typeof manualUpdates>): string[] =>
    manualUpdates(...args).map(({ command }) => command)
  expect(commands('claude', 'mac')).toEqual([
    'claude update',
    'brew upgrade --cask homebrew/cask/claude-code',
    'npm install -g @anthropic-ai/claude-code@latest'
  ])
  expect(commands('claude', 'windows')).toEqual([
    'claude update',
    'winget upgrade Anthropic.ClaudeCode',
    'npm install -g @anthropic-ai/claude-code@latest'
  ])
  expect(commands('grok', 'mac')).toEqual(['grok update'])
})
