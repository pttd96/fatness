import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  BookmarkPlus,
  Calendar,
  CheckCircle2,
  Clock,
  Dumbbell,
  Flame,
  Layers,
  Link2,
  Pencil,
  Sparkles,
} from 'lucide-react'
import type { AiPlanDraft, SavedPlanWithExercises } from '../types'

interface AiPlanPreviewProps {
  draft: AiPlanDraft | null
  generating: boolean
  canGeneratePlan: boolean
  planReady: boolean
  saving: boolean
  savedPlan: SavedPlanWithExercises | null
  saveError: string | null
  canCreateMoreSavedPlans: boolean
  savedCount: number
  savedLimit: number
  targetLabel: string
  profileHints: string[]
  onGeneratePlan: () => Promise<void>
  onSaveToMyPlans: (customName: string) => Promise<void>
  onOpenSavedInEditor: (plan: SavedPlanWithExercises) => void
  onBackToPlans: () => void
}

function formatSplitLabel(splitType: string): string {
  return splitType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function formatRest(seconds: number | null | undefined): string | null {
  if (seconds == null || seconds <= 0) return null
  if (seconds < 60) return `${seconds}s rest`
  const mins = Math.floor(seconds / 60)
  const rem = seconds % 60
  return rem > 0 ? `${mins}m ${rem}s rest` : `${mins}m rest`
}

export function AiPlanPreview({
  draft,
  generating,
  canGeneratePlan,
  planReady,
  saving,
  savedPlan,
  saveError,
  canCreateMoreSavedPlans,
  savedCount,
  savedLimit,
  targetLabel,
  profileHints,
  onGeneratePlan,
  onSaveToMyPlans,
  onOpenSavedInEditor,
  onBackToPlans,
}: AiPlanPreviewProps) {
  const [planName, setPlanName] = useState('')

  useEffect(() => {
    if (draft?.name) {
      setPlanName(draft.name)
    }
  }, [draft?.name])

  const totalExercises =
    draft?.days.reduce((sum, day) => sum + day.exercises.length, 0) ?? 0

  if (generating) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400 animate-pulse">
          <Sparkles className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
            Building Weekly Plan Preview...
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
            Matching every movement strictly against the Fatness exercise catalog.
          </p>
        </div>
        <div className="w-full max-w-sm space-y-2.5 pt-2">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-14 rounded-2xl bg-slate-100 dark:bg-slate-800/80 animate-pulse"
            />
          ))}
        </div>
      </div>
    )
  }

  if (!draft) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 dark:text-slate-400">
          <Calendar className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-sm">
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
            Live Plan Preview
          </h3>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
            Discuss your goals in the chat. Once you agree on the plan proposal, click below (or
            reply <span className="font-semibold text-slate-700 dark:text-slate-200">&ldquo;Yes&rdquo;</span>)
            to compile the strict catalog-validated preview.
          </p>
        </div>
        {canGeneratePlan && (
          <button
            type="button"
            onClick={onGeneratePlan}
            className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl font-bold text-xs sm:text-sm shadow-md transition-all ${
              planReady
                ? 'bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white shadow-emerald-600/25'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            Generate Plan Preview
          </button>
        )}
        {profileHints.length > 0 && (
          <div className="w-full max-w-sm rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 p-3.5 text-left space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Active Context · {targetLabel}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {profileHints.map((hint, idx) => (
                <span
                  key={idx}
                  className="px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  {hint}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                <Sparkles className="w-3 h-3" />
                Draft Preview
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                {formatSplitLabel(draft.split_type)}
              </span>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {draft.days.length}d · {totalExercises} exercises
              </span>
            </div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white mt-1.5 truncate">
              {draft.name}
            </h3>
            {draft.description && (
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">
                {draft.description}
              </p>
            )}
          </div>
          {canGeneratePlan && (
            <button
              type="button"
              onClick={onGeneratePlan}
              title="Re-compile the structured plan preview from the latest discussion"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 border border-slate-200 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold flex-shrink-0 transition-all"
            >
              <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              Refresh
            </button>
          )}
        </div>

        {draft.validation_warnings.length > 0 && (
          <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 text-amber-800 dark:text-amber-300 text-xs space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              Catalog Guard Adjustments
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
              {draft.validation_warnings.map((warn, i) => (
                <li key={i}>{warn}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Days list */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {draft.days.map((day) => {
          const supersetGroupsSeen = new Map<string, number>()
          let nextGroupNum = 1
          day.exercises.forEach((ex) => {
            if (ex.superset_group && !supersetGroupsSeen.has(ex.superset_group)) {
              supersetGroupsSeen.set(ex.superset_group, nextGroupNum++)
            }
          })

          return (
            <div
              key={day.day_index}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 overflow-hidden"
            >
              <div className="px-3.5 py-2.5 bg-slate-100/80 dark:bg-slate-800/70 border-b border-slate-200/80 dark:border-slate-700/70 flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                  Day {day.day_index}: {day.day_label}
                </span>
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex-shrink-0">
                  {day.exercises.length} moves
                </span>
              </div>

              <div className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
                {day.exercises.map((ex, idx) => {
                  const isCardio = ex.exercise_type === 'cardio'
                  const restLabel = formatRest(ex.rest_seconds)
                  const supersetNum = ex.superset_group
                    ? supersetGroupsSeen.get(ex.superset_group)
                    : undefined

                  return (
                    <div key={`${day.day_index}-${idx}-${ex.exercise_id}`} className="px-3.5 py-2.5 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
                          {isCardio ? (
                            <Flame className="w-3.5 h-3.5 text-orange-500 dark:text-orange-400 flex-shrink-0" />
                          ) : (
                            <Dumbbell className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                          )}
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {ex.exercise_name}
                          </span>
                          {supersetNum && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                              <Link2 className="w-2.5 h-2.5" />
                              SS {supersetNum}
                            </span>
                          )}
                        </div>

                        <div className="text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300 flex-shrink-0">
                          {isCardio ? (
                            <span>
                              {ex.target_duration_minutes ?? 20} min
                              {ex.target_distance_km ? ` · ${ex.target_distance_km} km` : ''}
                            </span>
                          ) : (
                            <span>
                              {ex.target_sets ?? 3} × {ex.target_reps || '8-10'}
                              {ex.target_weight_kg && ex.target_weight_kg > 0
                                ? ` @ ${ex.target_weight_kg} kg`
                                : ''}
                            </span>
                          )}
                        </div>
                      </div>

                      {(ex.target_intensity || restLabel || ex.coaching_notes) && (
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400 pl-5">
                          {ex.target_intensity && (
                            <span className="text-orange-600 dark:text-orange-400 font-semibold">
                              {ex.target_intensity}
                            </span>
                          )}
                          {restLabel && (
                            <span className="inline-flex items-center gap-0.5">
                              <Clock className="w-3 h-3" />
                              {restLabel}
                            </span>
                          )}
                          {ex.coaching_notes && <span className="italic">{ex.coaching_notes}</span>}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {/* Footer Save Actions */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/90 space-y-3">
        {saveError && (
          <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>{saveError}</span>
          </div>
        )}

        {savedPlan ? (
          <div className="space-y-2.5">
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
              <span>
                Saved to your plans as{' '}
                <strong className="font-extrabold">From AI Coach</strong>!
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onOpenSavedInEditor(savedPlan)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-sm transition-all"
              >
                <Pencil className="w-3.5 h-3.5" />
                Open in Editor
              </button>
              <button
                type="button"
                onClick={onBackToPlans}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs transition-all"
              >
                <Layers className="w-3.5 h-3.5" />
                View My Plans
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Save Plan Name
              </label>
              <input
                type="text"
                maxLength={120}
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="e.g. 4-Day Hypertrophy Upper/Lower"
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs sm:text-sm font-semibold focus:border-emerald-500 outline-none"
              />
            </div>

            {!canCreateMoreSavedPlans && (
              <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                Saved plan limit reached ({savedCount}/{savedLimit}). Delete an older saved plan
                in Plans Hub before saving this draft.
              </p>
            )}

            <button
              type="button"
              disabled={saving || !canCreateMoreSavedPlans}
              onClick={() => onSaveToMyPlans(planName.trim() || draft.name)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm shadow-md shadow-emerald-600/20 transition-all"
            >
              <BookmarkPlus className="w-4 h-4" />
              {saving ? 'Saving to My Plans...' : 'Save to My Plans (From AI Coach)'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
