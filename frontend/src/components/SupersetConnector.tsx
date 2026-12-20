import { useEffect, useState } from 'react'
import { Clock, Link2, X, Zap } from 'lucide-react'
import { formatRestSeconds, parseRestSecondsInput } from '../lib/supersets'

interface SupersetConnectorProps {
  restSeconds?: number | null
  editable?: boolean
  compact?: boolean
  onChangeRest?: (seconds: number | null) => void
}

/**
 * Visual connector rendered between two consecutive exercises inside a superset.
 * - Read-only mode: shows a clean vertical link stem + optional rest pill (e.g. "30s rest", "No rest").
 * - Editable mode: lets the user set or clear optional rest time in seconds directly on the connector.
 */
export function SupersetConnector({
  restSeconds = null,
  editable = false,
  compact = false,
  onChangeRest,
}: SupersetConnectorProps) {
  const [draft, setDraft] = useState<string>(
    restSeconds !== null && restSeconds !== undefined ? String(restSeconds) : ''
  )

  useEffect(() => {
    setDraft(restSeconds !== null && restSeconds !== undefined ? String(restSeconds) : '')
  }, [restSeconds])

  const formatted = formatRestSeconds(restSeconds)

  if (!editable) {
    return (
      <div
        className={`relative flex items-center justify-center ${
          compact ? 'py-0.5 my-0.5' : 'py-1 my-0.5'
        }`}
      >
        <div
          aria-hidden="true"
          className="absolute left-5 top-0 bottom-0 w-0.5 bg-indigo-300/80 dark:bg-indigo-700/80"
        />
        <div
          aria-hidden="true"
          className="w-full h-px bg-indigo-200/70 dark:bg-indigo-800/60"
        />
        <div
          className={`absolute inline-flex items-center gap-1 rounded-full border font-semibold whitespace-nowrap ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
          } ${
            formatted
              ? restSeconds === 0
                ? 'bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700'
                : 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-700 shadow-2xs'
              : 'bg-indigo-50 dark:bg-indigo-950/80 text-indigo-500 dark:text-indigo-400 border-indigo-200/80 dark:border-indigo-800/80'
          }`}
        >
          {formatted ? (
            restSeconds === 0 ? (
              <>
                <Zap className="w-3 h-3 text-indigo-500 dark:text-indigo-400" />
                <span>No rest</span>
              </>
            ) : (
              <>
                <Clock className="w-3 h-3 text-indigo-500 dark:text-indigo-400" />
                <span>{formatted} rest</span>
              </>
            )
          ) : (
            <Link2 className="w-3 h-3" />
          )}
        </div>
      </div>
    )
  }

  const commitDraft = (raw: string) => {
    if (!onChangeRest) return
    const nextVal = parseRestSecondsInput(raw)
    if (nextVal !== (restSeconds ?? null)) {
      onChangeRest(nextVal)
    }
  }

  return (
    <div className="relative flex items-center justify-center py-1.5 my-0.5">
      <div
        aria-hidden="true"
        className="absolute left-5 top-0 bottom-0 w-0.5 bg-indigo-300/80 dark:bg-indigo-700/80"
      />
      <div
        aria-hidden="true"
        className="w-full h-px bg-indigo-200/70 dark:bg-indigo-800/60"
      />
      <div className="relative z-10 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 shadow-2xs text-[11px]">
        <Link2 className="w-3 h-3 text-indigo-500 dark:text-indigo-400 flex-shrink-0" />
        <span className="text-indigo-700 dark:text-indigo-300 font-semibold">Rest:</span>
        <input
          type="number"
          min="0"
          step="5"
          inputMode="numeric"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
          }}
          onBlur={() => commitDraft(draft)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            }
          }}
          placeholder="opt"
          aria-label="Rest between superset exercises (seconds)"
          className="w-12 px-1.5 py-0.5 rounded-md bg-indigo-50/70 dark:bg-slate-800 border border-indigo-200 dark:border-slate-700 text-center font-mono text-[11px] font-bold text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 focus:border-indigo-500 outline-none"
        />
        <span className="text-slate-400 dark:text-slate-500 font-medium">s</span>
        {draft !== '' && (
          <button
            type="button"
            onClick={() => {
              setDraft('')
              onChangeRest?.(null)
            }}
            title="Clear rest time"
            className="p-0.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  )
}
