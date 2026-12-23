import { expect, it } from 'vitest'
import { updateCommand, updateOutcome } from '../../src/main/agents/cli-update'
import { t } from '../../src/renderer/src/strings/t'

it("upgrades a vendor's cask from the official tap, with the Homebrew that installed it", () => {
  expect(
    updateCommand(
      { command: '/opt/homebrew/bin/claude', args: [] },
      '/opt/homebrew/Caskroom/claude-code@latest/2.1.318/claude'
    )
  ).toEqual({
    command: '/opt/homebrew/bin/brew',
    args: ['upgrade', '--cask', 'homebrew/cask/claude-code@latest']
  })
})

it('leaves a cask the official tap does not have to its own tap', () => {
  expect(
    updateCommand(
      { command: '/usr/local/bin/codex', args: [] },
      '/usr/local/Caskroom/acme-codex/0.164.0/codex'
    )
  ).toEqual({ command: '/usr/local/bin/brew', args: ['upgrade', '--cask', 'acme-codex'] })
})

it("runs any other install's own update command, after the arguments that start it", () => {
  const codex = '/Users/me/.nvm/versions/node/v22/bin/codex'
  expect(
    updateCommand(
      { command: codex, args: [] },
      '/Users/me/.nvm/versions/node/v22/lib/node_modules/@openai/codex/bin/codex.js'
    )
  ).toEqual({ command: codex, args: ['update'] })
  const node = 'C:\\Program Files\\nodejs\\node.exe'
  expect(updateCommand({ command: node, args: ['C:\\npm\\codex.js'] }, node)).toEqual({
    command: node,
    args: ['C:\\npm\\codex.js', 'update']
  })
})

it('is updated only when the CLI read afterwards meets the minimum', () => {
  expect(updateOutcome('claude', 0, '', '2.1.319', '2.1.319')).toEqual({
    kind: 'installed',
    version: '2.1.319'
  })
  expect(updateOutcome('claude', 0, '', '2.1.99', '2.1.319')).toEqual({
    kind: 'failed',
    reason: t('cliUpdate.stillOld', { agent: 'Claude', version: '2.1.99', minimum: '2.1.319' })
  })
  expect(updateOutcome('codex', 0, '', null, '0.165.0')).toEqual({
    kind: 'failed',
    reason: t('cliUpdate.notFoundAfter', { agent: 'Codex' })
  })
})

it("gives the updater's last stderr line, or its exit code, as the reason it failed", () => {
  expect(updateOutcome('codex', 2, 'npm error\nEACCES\n', null, '0.165.0')).toEqual({
    kind: 'failed',
    reason: 'EACCES'
  })
  expect(updateOutcome('codex', 2, '', null, '0.165.0')).toEqual({
    kind: 'failed',
    reason: t('cliUpdate.exitCode', { code: 2 })
  })
})
