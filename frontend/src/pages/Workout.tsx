import { useEffect, useState } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Save,
  Youtube,
  Info,
} from 'lucide-react'
import { api } from '../lib/api'
import type { PlannedExerciseWithDetails, WeeklyPlanWithExercises } from '../types'

export function Workout() {
  const { dayIndex } = useParams<{ dayIndex: string }>()
  const navigate = useNavigate()

  const currentDayNum = parseInt(dayIndex || '1', 10)
  const [plan, setPlan] = useState<WeeklyPlanWithExercises | null>(null)
  const [logs, setLogs] = useState<Record<string, string>>({})
  const [savingId, setSavingId] = useState<string | null>(null)
  const [savedSuccessId, setSavedSuccessId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      try {
        setLoading(true)
        let loadedPlan: WeeklyPlanWithExercises | null = null
        try {
          loadedPlan = await api.plans.getCurrent()
        } catch {
          loadedPlan = null
        }

        setPlan(loadedPlan)

        if (loadedPlan) {
          const initialLogs: Record<string, string> = {}
          loadedPlan.exercises.forEach((ex) => {
            if (ex.actual_log) {
              initialLogs[ex.id] = ex.actual_log
            }
          })
          setLogs(initialLogs)
        }
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [])

  const dayExercises = (plan?.exercises.filter((ex) => ex.day_index === currentDayNum) || [])
    .slice()
    .sort((a, b) => (a.exercise_order || 0) - (b.exercise_order || 0))
  const dayLabel = dayExercises[0]?.day_label || `Day ${currentDayNum}`
  const completedCount = dayExercises.filter(
    (ex) => ex.status === 'completed' || Boolean(ex.logged_at)
  ).length

  const allDayIndexes = Array.from(new Set(plan?.exercises.map((e) => e.day_index) || [])).sort((a, b) => a - b)
  const currentIdxPos = allDayIndexes.indexOf(currentDayNum)
  const prevDay = currentIdxPos > 0 ? allDayIndexes[currentIdxPos - 1] : null
  const nextDay = currentIdxPos < allDayIndexes.length - 1 ? allDayIndexes[currentIdxPos + 1] : null

  const handleLogChange = (exerciseId: string, val: string) => {
    setLogs((prev) => ({ ...prev, [exerciseId]: val }))
  }

  const handleSaveLog = async (exercise: PlannedExerciseWithDetails) => {
    const text = logs[exercise.id] || ''
    setSavingId(exercise.id)

    try {
      const trimmedText = text.trim() ? text.trim() : null
      await api.logs.updateLog(exercise.id, {
        actual_log: trimmedText,
        status: 'completed',
      })

      // Keep local plan state synced
      if (plan) {
        const updatedExercises = plan.exercises.map((e) =>
          e.id === exercise.id
            ? {
                ...e,
                status: 'completed' as const,
                actual_log: trimmedText,
                logged_at: e.logged_at || new Date().toISOString(),
              }
            : e
        )
        const updatedPlan = { ...plan, exercises: updatedExercises }
        setPlan(updatedPlan)
        try {
          localStorage.setItem('fatness_current_plan', JSON.stringify(updatedPlan))
        } catch {}
      }

      setSavedSuccessId(exercise.id)
      setTimeout(() => setSavedSuccessId(null), 2500)
    } catch (err: any) {
      alert(`Failed to save log: ${err.message}`)
    } finally {
      setSavingId(null)
    }
  }

  const handleUnmarkLog = async (exercise: PlannedExerciseWithDetails) => {
    setSavingId(exercise.id)

    try {
      await api.logs.updateLog(exercise.id, {
        actual_log: null,
        status: 'active',
      })

      if (plan) {
        const updatedExercises = plan.exercises.map((e) =>
          e.id === exercise.id
            ? {
                ...e,
                status: 'active' as const,
                actual_log: null,
                logged_at: null,
              }
            : e
        )
        const updatedPlan = { ...plan, exercises: updatedExercises }
        setPlan(updatedPlan)
        try {
          localStorage.setItem('fatness_current_plan', JSON.stringify(updatedPlan))
        } catch {}
      }

      setLogs((prev) => {
        const next = { ...prev }
        delete next[exercise.id]
        return next
      })
    } catch (err: any) {
      alert(`Failed to unmark: ${err.message}`)
    } finally {
      setSavingId(null)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500 dark:text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mr-3" />
        Loading workout session...
      </div>
    )
  }

  if (!plan) {
    return (
      <div className="max-w-2xl mx-auto py-16 px-4 text-center space-y-6">
        <div className="inline-flex p-4 rounded-3xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 shadow-xs">
          <Dumbbell className="w-10 h-10" />
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            No Active Workout Plan
          </h2>
          <p className="text-slate-600 dark:text-slate-400 text-sm max-w-md mx-auto leading-relaxed">
            You don't have an active training split to log exercises for. Create a plan first to start logging your sets and weights.
          </p>
        </div>
        <div>
          <button
            type="button"
            onClick={() => navigate('/builder')}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
          >
            Go to Plan Builder
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-20">
      {/* Header & Day Nav */}
      <div className="flex items-center justify-between">
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Dashboard
        </Link>

        {/* Previous / Next Day Quick Switcher */}
        <div className="flex items-center gap-2">
          {prevDay !== null && (
            <button
              onClick={() => navigate(`/workout/${prevDay}`)}
              className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 transition-all text-xs font-semibold flex items-center gap-1 shadow-xs"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Day {prevDay}
            </button>
          )}
          {nextDay !== null && (
            <button
              onClick={() => navigate(`/workout/${nextDay}`)}
              className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 transition-all text-xs font-semibold flex items-center gap-1 shadow-xs"
            >
              Day {nextDay} <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="border-b border-slate-200 dark:border-slate-800 pb-4">
        <div className="flex flex-wrap items-center gap-2 mb-1.5">
          <span className="inline-block px-2.5 py-0.5 rounded-md text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
            SESSION {currentDayNum}
          </span>
          {dayExercises.length > 0 && (
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${
                completedCount === dayExercises.length
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              {completedCount}/{dayExercises.length} done
            </span>
          )}
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
          {dayLabel}
        </h1>
      </div>

      {/* Exercises List */}
      <div className="space-y-2.5">
        {dayExercises.length === 0 ? (
          <div className="text-center py-10 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-medium text-sm">
            No exercises scheduled for this day.
          </div>
        ) : (
          dayExercises.map((exercise, idx) => {
            const isCompleted = exercise.status === 'completed' || Boolean(exercise.logged_at)
            const isSaving = savingId === exercise.id
            const isJustSaved = savedSuccessId === exercise.id

            return (
              <div
                key={exercise.id}
                className={`rounded-2xl border transition-all px-4 py-3 shadow-2xs ${
                  isCompleted
                    ? 'bg-emerald-50/30 dark:bg-emerald-950/15 border-emerald-300/90 dark:border-emerald-800/80'
                    : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800'
                }`}
              >
                {/* Row 1: Index, Name, Muscle, Inline Targets, Form Link */}
                <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-5 text-center font-mono text-xs font-bold flex-shrink-0 ${
                        isCompleted
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {idx + 1}
                    </span>
                    {isCompleted && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                    )}
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
                      {exercise.exercise_name}
                    </h2>
                    <span className="px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex-shrink-0">
                      {exercise.muscle_group}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 pl-7 sm:pl-0 flex-shrink-0">
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70 font-mono text-xs tabular-nums">
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        {exercise.target_sets || '—'}×{exercise.target_reps || '—'}
                      </span>
                      <span className="text-slate-300 dark:text-slate-600">·</span>
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        {exercise.target_weight_kg ? `${exercise.target_weight_kg} kg` : 'BW'}
                      </span>
                    </div>

                    {exercise.youtube_url && (
                      <a
                        href={exercise.youtube_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Watch Form Tutorial"
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-900/60 text-red-700 dark:text-red-300 border border-red-200/80 dark:border-red-800/80 transition-colors"
                      >
                        <Youtube className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                        <span className="hidden sm:inline">Form</span>
                      </a>
                    )}
                  </div>
                </div>

                {/* Optional Coaching Cue */}
                {exercise.coaching_notes && (
                  <p className="mt-1.5 pl-7 text-xs text-slate-500 dark:text-slate-400 italic flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-slate-400 dark:text-slate-500" />
                    <span className="line-clamp-2">{exercise.coaching_notes}</span>
                  </p>
                )}

                {/* Row 2: Slim 1-line Remark Input + Done/Save/Undo Actions */}
                <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    type="text"
                    value={logs[exercise.id] ?? ''}
                    onChange={(e) => handleLogChange(exercise.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !isSaving) {
                        e.preventDefault()
                        handleSaveLog(exercise)
                      }
                    }}
                    placeholder="Optional remarks (e.g. 4×8 @ 82.5kg, felt strong)"
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-slate-50/70 dark:bg-slate-800/70 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 text-xs outline-none transition-all"
                  />

                  <div className="flex items-center justify-end gap-2 flex-shrink-0">
                    {exercise.logged_at && (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium tabular-nums">
                        {new Date(exercise.logged_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    )}

                    {isCompleted && (
                      <button
                        type="button"
                        onClick={() => handleUnmarkLog(exercise)}
                        disabled={isSaving}
                        title="Unmark as done"
                        className="px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                      >
                        Undo
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleSaveLog(exercise)}
                      disabled={isSaving}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                        isCompleted && !isJustSaved
                          ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-2xs'
                      }`}
                    >
                      {isSaving ? (
                        'Saving...'
                      ) : isJustSaved ? (
                        <>
                          <Check className="w-3.5 h-3.5 stroke-[3]" /> Saved!
                        </>
                      ) : isCompleted ? (
                        <>
                          <Save className="w-3.5 h-3.5" /> Update
                        </>
                      ) : (
                        <>
                          <Check className="w-3.5 h-3.5 stroke-[3]" /> Mark Done
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
