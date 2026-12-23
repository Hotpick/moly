import { t } from '../../renderer/src/strings/t'
import { isOlderVersion } from '../../shared/cli-versions'
import type { AgentKind } from '../../shared/types'
import type { CliCommand } from './cli-command'
import { lastLine, type InstallOutcome } from './cli-installers'

const HOMEBREW_CASK = /^(?<prefix>.+)\/Caskroom\/(?<token>[^/]+)\//
// Named with their tap, so a copy installed from another tap that holds an old version still updates.
const OFFICIAL_CASKS = ['claude-code', 'claude-code@latest', 'codex']

/**
 * What updates the installed `cli`, whose file is `realPath` once links are followed. Claude's own
 * `update` only prints the brew command for a Homebrew install, so Homebrew is run directly.
 */
export function updateCommand(cli: CliCommand, realPath: string): CliCommand {
  const cask = HOMEBREW_CASK.exec(realPath)?.groups
  if (cask?.prefix && cask.token) {
    const { prefix, token } = cask
    const name = OFFICIAL_CASKS.includes(token) ? `homebrew/cask/${token}` : token
    return { command: `${prefix}/bin/brew`, args: ['upgrade', '--cask', name] }
  }
  return { command: cli.command, args: [...cli.args, 'update'] }
}

/** What one update run comes to. An updater can exit 0 without updating, so the version decides. */
export function updateOutcome(
  agent: AgentKind,
  exitCode: number,
  stderr: string,
  versionFound: string | null,
  minimum: string
): InstallOutcome {
  if (exitCode !== 0)
    return {
      kind: 'failed',
      reason: lastLine(stderr) ?? t('cliUpdate.exitCode', { code: exitCode })
    }
  const name = t(`vendor.${agent}`)
  if (versionFound === null)
    return { kind: 'failed', reason: t('cliUpdate.notFoundAfter', { agent: name }) }
  if (isOlderVersion(versionFound, minimum))
    return {
      kind: 'failed',
      reason: t('cliUpdate.stillOld', { agent: name, version: versionFound, minimum })
    }
  return { kind: 'installed', version: versionFound }
}
