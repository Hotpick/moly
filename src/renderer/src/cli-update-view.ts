import type { Platform } from '../../shared/platform'
import type { AgentKind, CliInstallEvent } from '../../shared/types'
import type { StringKey } from './strings/t'

export type CliUpdateStatus =
  | { kind: 'outdated' }
  | { kind: 'updating'; step: string | null }
  | { kind: 'updated'; version: string }
  | { kind: 'failed'; reason: string; output: string; folders: string[] }

interface ManualUpdate {
  label: StringKey
  command: string
}

const PACKAGES: Record<'claude' | 'codex', { npm: string; cask: string; winget?: string }> = {
  claude: {
    npm: '@anthropic-ai/claude-code',
    cask: 'claude-code',
    winget: 'Anthropic.ClaudeCode'
  },
  codex: { npm: '@openai/codex', cask: 'codex' }
}

export function cliUpdateStatus(event: CliInstallEvent | undefined): CliUpdateStatus {
  switch (event?.state) {
    case undefined:
      return { kind: 'outdated' }
    case 'installing':
      return { kind: 'updating', step: event.step ?? null }
    case 'installed':
      return { kind: 'updated', version: event.version }
    case 'failed': {
      const { reason, output, folders } = event
      return { kind: 'failed', reason, output, folders }
    }
  }
}

/** The commands that update the CLI by hand, one for each way it can have been installed. */
export function manualUpdates(agent: AgentKind, platform: Platform): ManualUpdate[] {
  const own: ManualUpdate = { label: 'cliUpdate.installer', command: `${agent} update` }
  if (agent === 'grok') return [own]
  const { npm, cask, winget } = PACKAGES[agent]
  const updates: ManualUpdate[] = [own]
  if (platform === 'mac')
    updates.push({
      label: 'cliUpdate.homebrew',
      command: `brew upgrade --cask homebrew/cask/${cask}`
    })
  else if (winget) updates.push({ label: 'cliUpdate.winget', command: `winget upgrade ${winget}` })
  updates.push({ label: 'cliUpdate.npm', command: `npm install -g ${npm}@latest` })
  return updates
}
