import { Check, Copy } from 'lucide-react'
import { Fragment, useId, useState } from 'react'
import type { AgentKind } from '../../../shared/types'
import { cliUpdateStatus, manualUpdates } from '../cli-update-view'
import { agentName } from '../format'
import { useCopyFeedback } from '../hooks'
import { pauseOffscreen } from '../offscreen-motion'
import { currentPlatform } from '../platform'
import { run, useMoly } from '../store'
import { t } from '../strings/t'
import { InstallDetails, Problem } from './CliInstallControl'
import { StatusGlyph } from './StatusGlyph'

// What a session stopped by an outdated CLI offers: the update, the commands to do it by hand, and the restart.
export function CliUpdateOffer({
  agent,
  sessionId
}: {
  agent: AgentKind
  sessionId: string
}): React.JSX.Element {
  const status = cliUpdateStatus(useMoly((store) => store.cliInstalls[agent]))
  const starting = useMoly((store) => Boolean(store.liveActivities[sessionId]?.startingSince))
  const [manual, setManual] = useState(false)
  const manualId = useId()
  const name = agentName(agent)
  const startAgain = (): void => run(window.moly.restartSession(sessionId), sessionId)

  if (status.kind === 'updating') return <UpdateProgress name={name} step={status.step} />
  // Main starts the session again by itself; the button is for a start that did not work.
  if (status.kind === 'updated')
    return (
      <div className="mt-2 grid justify-items-start gap-2 text-xs">
        <p role="status" className="flex items-center gap-1.5">
          <StatusGlyph state="done" />
          {t('cliUpdate.updated', { agent: name, version: status.version })}
        </p>
        {!starting && (
          <button type="button" className="btn btn-primary" onClick={startAgain}>
            {t('cliUpdate.startAgain')}
          </button>
        )}
      </div>
    )
  return (
    <div className="mt-2 grid gap-2 text-xs text-muted">
      {status.kind === 'failed' && (
        <div>
          <Problem text={t('cliUpdate.failed', { reason: status.reason })} alert />
          <InstallDetails output={status.output} folders={status.folders} />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => run(window.moly.updateCli(agent), sessionId)}
        >
          {t(status.kind === 'failed' ? 'cliUpdate.retry' : 'cliUpdate.update')}
        </button>
        <button
          type="button"
          className="btn"
          aria-expanded={manual}
          aria-controls={manual ? manualId : undefined}
          onClick={() => setManual(!manual)}
        >
          {t('cliUpdate.manual')}
        </button>
      </div>
      {manual && (
        <div id={manualId} className="grid justify-items-start gap-2 border-t border-line pt-2.5">
          <p>{t('cliUpdate.manualHelp', { agent: name })}</p>
          <ManualCommands agent={agent} />
          <button type="button" className="btn" disabled={starting} onClick={startAgain}>
            {t('cliUpdate.startAgain')}
          </button>
        </div>
      )}
    </div>
  )
}

// Updaters report no percentage when Moly runs them, so the bar only shows that work goes on.
function UpdateProgress({ name, step }: { name: string; step: string | null }): React.JSX.Element {
  const title = t('cliUpdate.updating', { agent: name })
  return (
    <div className="mt-2 grid gap-1.5 text-xs">
      <p role="status">{title}</p>
      <div
        ref={pauseOffscreen}
        role="progressbar"
        aria-label={title}
        aria-valuetext={step ?? undefined}
        className="h-1.5 overflow-hidden rounded-[3px] bg-fill-2"
      >
        <span className="working-bar block h-full rounded-[3px]" />
      </div>
      <p className="truncate text-muted" title={step ?? undefined}>
        {step ?? t('cliUpdate.preparing')}
      </p>
    </div>
  )
}

function ManualCommands({ agent }: { agent: AgentKind }): React.JSX.Element {
  const { feedback, copy } = useCopyFeedback()
  return (
    <>
      <dl className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1">
        {manualUpdates(agent, currentPlatform()).map(({ label, command }) => {
          const copied = feedback?.value === command && feedback.status === 'copied'
          const copyLabel = t('cliUpdate.copyCommand', { command })
          return (
            <Fragment key={command}>
              <dt>{t(label)}</dt>
              <dd className="flex min-w-0 items-center gap-1">
                <code className="font-mono text-[11px] text-fg select-text [overflow-wrap:anywhere]">
                  {command}
                </code>
                <button
                  type="button"
                  className="icon-btn sm"
                  aria-label={copyLabel}
                  title={copyLabel}
                  onClick={() => void copy(command)}
                >
                  {copied ? <Check className="lucide" /> : <Copy className="lucide" />}
                </button>
              </dd>
            </Fragment>
          )
        })}
      </dl>
      <p role="status" className={feedback ? undefined : 'sr-only'}>
        {feedback && t(feedback.status === 'copied' ? 'header.copied' : 'header.copyFailed')}
      </p>
    </>
  )
}
