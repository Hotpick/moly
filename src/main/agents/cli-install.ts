import { stripVTControlCharacters } from 'node:util'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import type { Platform } from '../../shared/platform'
import type { AgentKind, CliCheck, CliInstallResult, MolyEvent } from '../../shared/types'
import { spawnProcess, type ChildProcess } from '../process/spawn'
import { stopProcessTree } from '../process/stop-tree'
import type { CliCommand } from './cli-command'
import { installOutcome, lastLine, type InstallOutcome } from './cli-installers'
import { updateOutcome } from './cli-update'

// A vendor installer downloads a CLI of a few hundred MB; a stalled download must still end.
export const INSTALL_DEADLINE_MS = 15 * 60_000
export const INSTALL_OUTPUT_LIMIT_BYTES = 256 * 1024
// The reason is read from the last line of stderr; its tail is all that is needed.
const STDERR_LIMIT_BYTES = 16 * 1024
const STEP_LIMIT = 200
const HOMEBREW_STEP_MARK = /^==> /

export interface CliInstallServiceDeps {
  platform: Platform
  installer: (agent: AgentKind) => CliCommand
  updater: (agent: AgentKind) => Promise<CliCommand & { env: NodeJS.ProcessEnv }>
  minimumVersion: (agent: AgentKind) => string
  /** Re-reads one CLI on a fresh PATH; `folders` are the ones that read searched. */
  refresh: (agent: AgentKind) => Promise<{ check: CliCheck; folders: string[] }>
  emit: (event: MolyEvent) => void
  /** Called once a CLI is installed or updated, after its result event. */
  onInstalled: (agent: AgentKind) => void
}

type RunnableCli = CliCommand & { env?: NodeJS.ProcessEnv }

interface Task {
  command: (agent: AgentKind) => RunnableCli | Promise<RunnableCli>
  outcome: (
    agent: AgentKind,
    exitCode: number,
    stderr: string,
    version: string | null
  ) => InstallOutcome
}

type InstallerEnd = { code: number } | { reason: string }

interface InstallerRun {
  end: InstallerEnd
  output: string
  stderr: string
}

interface RunningInstaller {
  child: ChildProcess
  startedAt: number
  closed: Promise<void>
}

// Runs a vendor's installer or updater, at most one per agent, then re-reads that CLI. Its progress and result reach
// the app only as `cli-install` events. The output can hold paths under the user's home: it goes to the
// renderer's Details only, never to a log.
export class CliInstallService {
  private readonly running = new Map<AgentKind, Promise<void>>()
  private readonly children = new Set<RunningInstaller>()
  private disposed = false

  constructor(private readonly deps: CliInstallServiceDeps) {}

  /** Settles once the result event is out; a call while that agent's installer runs joins it. */
  install(agent: AgentKind): Promise<void> {
    if (this.deps.platform !== 'windows')
      return Promise.reject(new Error(t('cliInstall.windowsOnly')))
    return this.start(agent, { command: this.deps.installer, outcome: installOutcome })
  }

  /** Updates an installed CLI to its latest version; settles and joins like install. */
  update(agent: AgentKind): Promise<void> {
    return this.start(agent, {
      command: this.deps.updater,
      outcome: (...ended) => updateOutcome(...ended, this.deps.minimumVersion(agent))
    })
  }

  private start(agent: AgentKind, task: Task): Promise<void> {
    if (this.disposed) return Promise.reject(new Error(t('errors.quitting')))
    const existing = this.running.get(agent)
    if (existing) return existing
    const run = this.run(agent, task).finally(() => this.running.delete(agent))
    this.running.set(agent, run)
    return run
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await Promise.all(
      [...this.children].map(async ({ child, startedAt, closed }) => {
        await stopProcessTree(child, startedAt)
        await closed
      })
    )
  }

  private async run(agent: AgentKind, task: Task): Promise<void> {
    this.deps.emit({ type: 'cli-install', agent, state: 'installing' })
    const result = await this.attempt(agent, task).catch((error: unknown): CliInstallResult =>
      failed(messageOf(error), '', [])
    )
    if (this.disposed) throw new Error(t('errors.quitting'))
    this.deps.emit({ type: 'cli-install', agent, ...result })
    if (result.state === 'installed') this.deps.onInstalled(agent)
  }

  private async attempt(agent: AgentKind, task: Task): Promise<CliInstallResult> {
    const showStep = (step: string): void =>
      this.deps.emit({ type: 'cli-install', agent, state: 'installing', step })
    const command = await task.command(agent)
    if (this.disposed) throw new Error(t('errors.quitting'))
    const { end, output, stderr } = await this.runInstaller(command, showStep)
    if (this.disposed) throw new Error(t('errors.quitting'))
    showStep(t('cliInstall.checking', { agent: t(`vendor.${agent}`) }))
    let reading: { check: CliCheck; folders: string[] }
    try {
      reading = await this.deps.refresh(agent)
    } catch (error) {
      return failed(messageOf(error), output, [])
    }
    const { check, folders } = reading
    const outcome =
      'code' in end
        ? task.outcome(agent, end.code, stderr, check.current[agent])
        : { kind: 'failed' as const, reason: end.reason }
    return outcome.kind === 'installed'
      ? { state: 'installed', version: outcome.version, output, folders }
      : failed(outcome.reason, output, folders)
  }

  private async runInstaller(
    cli: RunnableCli,
    showStep: (step: string) => void
  ): Promise<InstallerRun> {
    // stopProcessTree stops a process group on macOS, so the child must lead one there.
    const child = spawnProcess(cli.command, cli.args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
      env: cli.env
    })
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
    const running = { child, startedAt: Date.now(), closed }
    this.children.add(running)
    const output = new OutputTail(INSTALL_OUTPUT_LIMIT_BYTES)
    const stderr = new OutputTail(STDERR_LIMIT_BYTES)
    child.stdout.on('data', (chunk: Buffer) => {
      output.push(chunk)
      const step = lastLine(stripVTControlCharacters(chunk.toString('utf8')))
      if (step !== undefined && !this.disposed)
        showStep(step.replace(HOMEBREW_STEP_MARK, '').slice(0, STEP_LIMIT))
    })
    child.stderr.on('data', (chunk: Buffer) => {
      output.push(chunk)
      stderr.push(chunk)
    })
    const ended = Promise.withResolvers<InstallerEnd | 'deadline'>()
    child.once('error', (error) => ended.resolve({ reason: messageOf(error) }))
    child.once('close', (code: number | null) =>
      ended.resolve(code === null ? { reason: t('cliInstall.stopped') } : { code })
    )
    const timer = setTimeout(() => ended.resolve('deadline'), INSTALL_DEADLINE_MS)
    const end = await ended.promise
    clearTimeout(timer)
    if (end !== 'deadline') {
      this.children.delete(running)
      return { end, output: output.text(), stderr: stderr.text() }
    }
    const timedOut = { reason: t('cliInstall.timedOut') }
    try {
      await stopProcessTree(child, running.startedAt)
      await closed
    } catch (error) {
      // Still held in `children`, so quitting tries to stop it again.
      return { end: timedOut, output: `${output.text()}\n${messageOf(error)}`, stderr: '' }
    }
    this.children.delete(running)
    return { end: timedOut, output: output.text(), stderr: '' }
  }
}

function failed(reason: string, output: string, folders: string[]): CliInstallResult {
  return { state: 'failed', reason, output, folders }
}

/** The last `limit` bytes written, decoded as UTF-8 with any invalid byte shown as U+FFFD. */
class OutputTail {
  private readonly chunks: Buffer[] = []
  private kept = 0
  private written = 0

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk)
    this.kept += chunk.length
    this.written += chunk.length
    let first = this.chunks[0]
    while (first !== undefined && this.kept - first.length >= this.limit) {
      this.chunks.shift()
      this.kept -= first.length
      first = this.chunks[0]
    }
  }

  text(): string {
    const tail = Buffer.concat(this.chunks)
      .subarray(Math.max(0, this.kept - this.limit))
      .toString('utf8')
    return this.written > this.limit ? `…${tail}` : tail
  }
}
