import { useEffect, useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router-dom'
import {
  Activity,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dumbbell,
  ExternalLink,
  Flame,
  Heart,
  Info,
  Link2,
  Plus,
  Send,
  X,
  Youtube,
} from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../hooks/useAuth'
import { SupersetConnector } from '../components/SupersetConnector'
import { ExerciseThumbnail } from '../components/ExerciseThumbnail'
import { ExerciseDetailModal } from '../components/ExerciseDetailModal'
import { resolveExerciseThumbnail } from '../lib/youtube'
import {
  buildDayBlocks,
  formatRestSeconds,
} from '../lib/supersets'
import {
  buildInitialSetRows,
  formatSetLog,
  normalizeNumberToken,
  resolveDefaultReps,
  resolveDefaultWeight,
  type SetRowDraft,
} from '../lib/setLogParser'
import {
  buildInitialCardioDraft,
  formatCardioLog,
  formatCardioTargetSummary,
  isCardioExercise,
  MAX_HEART_RATE_BPM,
  MIN_HEART_RATE_BPM,
  parseHeartRateInput,
  type CardioLogDraft,
} from '../lib/cardioLogParser'
import {
  estimateCardioCalories,
  formatCalorieTooltip,
} from '../lib/calorieCalculator'
import type {
  BatchLogExerciseItem,
  Exercise,
  MuscleGroup,
  PlannedExerciseWithDetails,
  WeeklyPlanWithExercises,
} from '../types'

function hydrateDraftState(loadedPlan: WeeklyPlanWithExercises) {
  const rowsMap: Record<string, SetRowDraft[]> = {}
  const cardioMap: Record<string, CardioLogDraft> = {}
  const done: Record<string, boolean> = {}

  loadedPlan.exercises.forEach((ex) => {
    if (isCardioExercise(ex)) {
      cardioMap[ex.id] = buildInitialCardioDraft(ex.actual_log)
    } else {
      rowsMap[ex.id] = buildInitialSetRows(ex.actual_log, {
        targetSets: ex.target_sets,
        targetReps: ex.target_reps,
        targetWeightKg: ex.target_weight_kg,
      })
    }
    done[ex.id] = ex.status === 'completed' || Boolean(ex.logged_at)
  })

  return { rowsMap, cardioMap, done }
}

export function Workout() {
  const { dayIndex } = useParams<{ dayIndex: string }>()
  const navigate = useNavigate()
  const { userProfile } = useAuth()

  const currentDayNum = parseInt(dayIndex || '1', 10)
  const [plan, setPlan] = useState<WeeklyPlanWithExercises | null>(null)
  const [setRowsMap, setSetRowsMap] = useState<Record<string, SetRowDraft[]>>({})
  const [cardioDraftMap, setCardioDraftMap] = useState<Record<string, CardioLogDraft>>({})
  const [doneMap, setDoneMap] = useState<Record<string, boolean>>({})
  const [isDirty, setIsDirty] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitSuccess, setSubmitSuccess] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [brokenThumbIds, setBrokenThumbIds] = useState<Record<string, boolean>>({})
  const [viewingExercise, setViewingExercise] = useState<{
    exerciseId: string
    initialExercise: Partial<Exercise>
  } | null>(null)

  const openExerciseVideo = (exercise: PlannedExerciseWithDetails) => {
    setViewingExercise({
      exerciseId: exercise.exercise_id,
      initialExercise: {
        id: exercise.exercise_id,
        name: exercise.exercise_name,
        exercise_type: exercise.exercise_type || 'strength',
        muscle_group: (exercise.muscle_group as MuscleGroup | null) ?? null,
        youtube_url: exercise.youtube_url,
      },
    })
  }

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
          const { rowsMap, cardioMap, done } = hydrateDraftState(loadedPlan)
          setSetRowsMap(rowsMap)
          setCardioDraftMap(cardioMap)
          setDoneMap(done)
          setIsDirty(false)
          setSubmitSuccess(false)
          setSubmitError(null)
        }
      } finally {
        setLoading(false)
      }
    }

    load()
  }, [])

  // Reset transient feedback when switching days
  useEffect(() => {
    setSubmitSuccess(false)
    setSubmitError(null)
  }, [currentDayNum])

  const dayExercises = (plan?.exercises.filter((ex) => ex.day_index === currentDayNum) || [])
    .slice()
    .sort((a, b) => (a.exercise_order || 0) - (b.exercise_order || 0))
  const dayBlocks = buildDayBlocks(dayExercises)
  const dayLabel = dayExercises[0]?.day_label || `Day ${currentDayNum}`
  const doneCount = dayExercises.filter((ex) => Boolean(doneMap[ex.id])).length

  const allDayIndexes = Array.from(new Set(plan?.exercises.map((e) => e.day_index) || [])).sort(
    (a, b) => a - b
  )
  const currentIdxPos = allDayIndexes.indexOf(currentDayNum)
  const prevDay = currentIdxPos > 0 ? allDayIndexes[currentIdxPos - 1] : null
  const nextDay = currentIdxPos < allDayIndexes.length - 1 ? allDayIndexes[currentIdxPos + 1] : null

  const confirmNavigation = (to: string) => {
    if (isDirty) {
      const ok = window.confirm('You have unsubmitted workout changes. Leave without submitting?')
      if (!ok) return
    }
    if (plan) {
      const { rowsMap, cardioMap, done } = hydrateDraftState(plan)
      setSetRowsMap(rowsMap)
      setCardioDraftMap(cardioMap)
      setDoneMap(done)
      setIsDirty(false)
    }
    navigate(to)
  }

  const getRowsForExercise = (exercise: PlannedExerciseWithDetails): SetRowDraft[] => {
    return (
      setRowsMap[exercise.id] ||
      buildInitialSetRows(exercise.actual_log, {
        targetSets: exercise.target_sets,
        targetReps: exercise.target_reps,
        targetWeightKg: exercise.target_weight_kg,
      })
    )
  }

  const getCardioDraftForExercise = (exercise: PlannedExerciseWithDetails): CardioLogDraft => {
    return cardioDraftMap[exercise.id] || buildInitialCardioDraft(exercise.actual_log)
  }

  const handleCardioFieldChange = (
    exercise: PlannedExerciseWithDetails,
    field: keyof CardioLogDraft,
    value: string
  ) => {
    setCardioDraftMap((prev) => {
      const current = prev[exercise.id] || getCardioDraftForExercise(exercise)
      return {
        ...prev,
        [exercise.id]: { ...current, [field]: value },
      }
    })
    setIsDirty(true)
    setSubmitSuccess(false)
    setSubmitError(null)
  }

  const handleSetFieldChange = (
    exercise: PlannedExerciseWithDetails,
    rowIndex: number,
    field: 'weightKg' | 'reps',
    value: string
  ) => {
    setSetRowsMap((prev) => {
      const current = prev[exercise.id] ? [...prev[exercise.id]] : getRowsForExercise(exercise)
      current[rowIndex] = { ...current[rowIndex], [field]: value }
      return { ...prev, [exercise.id]: current }
    })
    setIsDirty(true)
    setSubmitSuccess(false)
    setSubmitError(null)
  }

  const handleAddSet = (exercise: PlannedExerciseWithDetails) => {
    setSetRowsMap((prev) => {
      const current = prev[exercise.id] ? [...prev[exercise.id]] : getRowsForExercise(exercise)
      return {
        ...prev,
        [exercise.id]: [...current, { reps: '', weightKg: '' }],
      }
    })
    setIsDirty(true)
    setSubmitSuccess(false)
    setSubmitError(null)
  }

  const handleRemoveSet = (exercise: PlannedExerciseWithDetails, rowIndex: number) => {
    setSetRowsMap((prev) => {
      const current = prev[exercise.id] ? [...prev[exercise.id]] : getRowsForExercise(exercise)
      if (current.length <= 1) return prev
      const next = current.filter((_, idx) => idx !== rowIndex)
      return { ...prev, [exercise.id]: next }
    })
    setIsDirty(true)
    setSubmitSuccess(false)
    setSubmitError(null)
  }

  const handleToggleDone = (exerciseId: string) => {
    setDoneMap((prev) => ({ ...prev, [exerciseId]: !prev[exerciseId] }))
    setIsDirty(true)
    setSubmitSuccess(false)
    setSubmitError(null)
  }

  const handleToggleSupersetDone = (exerciseIds: string[]) => {
    setDoneMap((prev) => {
      const allDone = exerciseIds.every((id) => Boolean(prev[id]))
      const next = { ...prev }
      exerciseIds.forEach((id) => {
        next[id] = !allDone
      })
      return next
    })
    setIsDirty(true)
    setSubmitSuccess(false)
    setSubmitError(null)
  }

  const handleSubmitWorkout = async () => {
    if (!plan || dayExercises.length === 0) return

    setIsSubmitting(true)
    setSubmitError(null)
    setSubmitSuccess(false)

    try {
      const items: BatchLogExerciseItem[] = dayExercises.map((ex) => {
        const isDone = Boolean(doneMap[ex.id])
        let actualLog: string | null = null

        if (isDone) {
          if (isCardioExercise(ex)) {
            const draft = getCardioDraftForExercise(ex)
            actualLog = formatCardioLog(draft, {
              targetDurationMinutes: ex.target_duration_minutes,
              targetDistanceKm: ex.target_distance_km,
              targetIntensity: ex.target_intensity,
            })
          } else {
            const rows = getRowsForExercise(ex)
            actualLog = formatSetLog(rows, {
              targetSets: ex.target_sets,
              targetReps: ex.target_reps,
              targetWeightKg: ex.target_weight_kg,
            })
          }
        }

        return {
          planned_exercise_id: ex.id,
          status: isDone ? 'completed' : 'active',
          actual_log: actualLog,
        }
      })

      const updatedPlan = await api.logs.batchUpdate(plan.id, items)
      setPlan(updatedPlan)
      const { rowsMap, cardioMap, done } = hydrateDraftState(updatedPlan)
      setSetRowsMap(rowsMap)
      setCardioDraftMap(cardioMap)
      setDoneMap(done)
      setIsDirty(false)
      setSubmitSuccess(true)

      try {
        localStorage.setItem('fatness_current_plan', JSON.stringify(updatedPlan))
      } catch {}
    } catch (err: any) {
      setSubmitError(err.message || 'Failed to submit workout logs')
    } finally {
      setIsSubmitting(false)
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
            No Active Plan For You
          </h2>
          <p className="text-slate-600 dark:text-slate-400 text-sm max-w-md mx-auto leading-relaxed">
            You don&apos;t have an active training plan yet. Go to Plan Builder to create or
            activate a plan, or link a Coach in Profile Settings.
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
    <div className="max-w-4xl mx-auto space-y-4 pb-24">
      {/* Header & Day Nav */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => confirmNavigation('/dashboard')}
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Dashboard
        </button>

        {/* Previous / Next Day Quick Switcher */}
        <div className="flex items-center gap-2">
          {prevDay !== null && (
            <button
              type="button"
              onClick={() => confirmNavigation(`/workout/${prevDay}`)}
              className="p-2 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 transition-all text-xs font-semibold flex items-center gap-1 shadow-xs"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Day {prevDay}
            </button>
          )}
          {nextDay !== null && (
            <button
              type="button"
              onClick={() => confirmNavigation(`/workout/${nextDay}`)}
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
                doneCount === dayExercises.length
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              {doneCount}/{dayExercises.length} done
            </span>
          )}
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
          {dayLabel}
        </h1>
      </div>

      {/* Exercises List */}
      <div className="space-y-3">
        {dayExercises.length === 0 ? (
          <div className="text-center py-10 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-medium text-sm">
            No exercises scheduled for this day.
          </div>
        ) : (
          dayBlocks.map((block) => {
            const renderExerciseCard = (
              exercise: PlannedExerciseWithDetails,
              orderLabel: string,
              isInSuperset: boolean
            ) => {
              const isDone = Boolean(doneMap[exercise.id])
              const isCardio = isCardioExercise(exercise)
              const rows = isCardio ? [] : getRowsForExercise(exercise)
              const cardioDraft = isCardio ? getCardioDraftForExercise(exercise) : null
              const defaultReps = resolveDefaultReps(exercise.target_reps)
              const defaultWeight = resolveDefaultWeight(exercise.target_weight_kg)
              const weightPlaceholder = normalizeNumberToken(defaultWeight)
              const repsPlaceholder = String(defaultReps)
              const serializedPreview = isCardio
                ? formatCardioLog(cardioDraft!, {
                    targetDurationMinutes: exercise.target_duration_minutes,
                    targetDistanceKm: exercise.target_distance_km,
                    targetIntensity: exercise.target_intensity,
                  })
                : formatSetLog(rows, {
                    targetSets: exercise.target_sets,
                    targetReps: exercise.target_reps,
                    targetWeightKg: exercise.target_weight_kg,
                  })
              const soloRestLabel = !isInSuperset ? formatRestSeconds(exercise.rest_seconds) : null

              return (
                <div
                  key={exercise.id}
                  className={`rounded-2xl border transition-all px-4 py-3 shadow-2xs ${
                    isDone
                      ? 'bg-emerald-50/35 dark:bg-emerald-950/15 border-emerald-300/90 dark:border-emerald-800/80'
                      : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800'
                  }`}
                >
                  {/* Row 1: Index, Name, Type/Muscle Badge, Inline Targets, Rest Badge, Form Link, Local Done Toggle */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`min-w-[1.5rem] text-center font-mono text-xs font-bold flex-shrink-0 ${
                          isInSuperset
                            ? isDone
                              ? 'px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300'
                              : 'px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300'
                            : isDone
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {orderLabel}
                      </span>
                      <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white min-w-0">
                        <Link
                          to={`/exercises/${exercise.exercise_id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`Open ${exercise.exercise_name} details & form video in new tab`}
                          className="group/exlink inline-flex items-center gap-1.5 max-w-full hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-md"
                        >
                          <span className="truncate group-hover/exlink:underline underline-offset-2">
                            {exercise.exercise_name}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 flex-shrink-0 text-slate-400 dark:text-slate-500 group-hover/exlink:text-emerald-600 dark:group-hover/exlink:text-emerald-400 transition-colors" />
                        </Link>
                      </h2>
                      {isCardio && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider font-bold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800 flex-shrink-0">
                          <Activity className="w-3 h-3" />
                          Cardio
                        </span>
                      )}
                      {exercise.muscle_group && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wider font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 flex-shrink-0">
                          {exercise.muscle_group.replace(/_/g, ' ')}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pl-7 sm:pl-0 flex-shrink-0">
                      {isCardio ? (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-50/70 dark:bg-orange-950/40 border border-orange-200/80 dark:border-orange-800/70 font-mono text-xs tabular-nums">
                          <span className="font-bold text-orange-800 dark:text-orange-300">
                            {formatCardioTargetSummary(exercise)}
                          </span>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70 font-mono text-xs tabular-nums">
                          <span className="font-bold text-slate-800 dark:text-slate-100">
                            {exercise.target_sets || '—'}×{exercise.target_reps || '—'}
                          </span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="font-bold text-emerald-700 dark:text-emerald-400">
                            {exercise.target_weight_kg ? `${exercise.target_weight_kg} kg` : 'BW'}
                          </span>
                        </div>
                      )}

                      {soloRestLabel && (
                        <span
                          title="Planned rest between sets"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700/80 whitespace-nowrap"
                        >
                          <Clock className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                          {exercise.rest_seconds === 0 ? 'No rest' : `${soloRestLabel} rest`}
                        </span>
                      )}

                      {exercise.youtube_url && (
                        resolveExerciseThumbnail({ youtube_url: exercise.youtube_url }) &&
                        !brokenThumbIds[exercise.id] ? (
                          <button
                            type="button"
                            onClick={() => openExerciseVideo(exercise)}
                            title={`Watch ${exercise.exercise_name} Form Tutorial`}
                            className="inline-flex items-center rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                          >
                            <ExerciseThumbnail
                              name={exercise.exercise_name}
                              exerciseType={exercise.exercise_type}
                              muscleGroup={exercise.muscle_group}
                              youtubeUrl={exercise.youtube_url}
                              variant="compact"
                              onBroken={() =>
                                setBrokenThumbIds((prev) => ({
                                  ...prev,
                                  [exercise.id]: true,
                                }))
                              }
                            />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openExerciseVideo(exercise)}
                            title="Watch Form Tutorial"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-900/60 text-red-700 dark:text-red-300 border border-red-200/80 dark:border-red-800/80 transition-colors"
                          >
                            <Youtube className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                            <span className="hidden sm:inline">Form</span>
                          </button>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() => handleToggleDone(exercise.id)}
                        title={
                          isDone
                            ? 'Click to unmark Done (local until Submit)'
                            : 'Mark exercise as Done (local until Submit)'
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                          isDone
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-2xs'
                            : 'bg-slate-100 hover:bg-emerald-50 dark:bg-slate-800 dark:hover:bg-emerald-950/60 text-slate-700 hover:text-emerald-700 dark:text-slate-300 dark:hover:text-emerald-300 border border-slate-200 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-800'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                        {isDone ? 'Done' : 'Mark Done'}
                      </button>
                    </div>
                  </div>

                  {/* Optional Coaching Cue */}
                  {exercise.coaching_notes && (
                    <p className="mt-1.5 pl-7 text-xs text-slate-500 dark:text-slate-400 italic flex items-start gap-1.5">
                      <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-slate-400 dark:text-slate-500" />
                      <span className="line-clamp-2">{exercise.coaching_notes}</span>
                    </p>
                  )}

                  {/* Logging Area: Cardio Inputs vs Strength Per-Set Table */}
                  {isCardio && cardioDraft ? (
                    (() => {
                      const trimmedDur = cardioDraft.durationMinutes.trim()
                      const parsedTypedDur =
                        trimmedDur !== '' ? Number.parseFloat(trimmedDur) : null
                      const resolvedDurForCalc =
                        parsedTypedDur !== null &&
                        Number.isFinite(parsedTypedDur) &&
                        parsedTypedDur > 0
                          ? parsedTypedDur
                          : exercise.target_duration_minutes &&
                            exercise.target_duration_minutes > 0
                          ? exercise.target_duration_minutes
                          : null

                      const trimmedHr = cardioDraft.avgHeartRateBpm.trim()
                      const parsedHr = parseHeartRateInput(trimmedHr)
                      const hasInvalidHr = trimmedHr !== '' && parsedHr === null

                      const calorieEstimate = estimateCardioCalories({
                        durationMinutes: resolvedDurForCalc,
                        avgHeartRateBpm: parsedHr,
                        profile: userProfile,
                      })
                      const missingWeightOnly =
                        calorieEstimate.status === 'incomplete' &&
                        parsedHr !== null &&
                        resolvedDurForCalc !== null &&
                        calorieEstimate.missingInputs.includes('weight')

                      return (
                        <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 pl-0 sm:pl-7 space-y-2">
                          <div className="flex flex-wrap items-center gap-2.5 text-xs">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                Duration
                              </span>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                min="1"
                                aria-label={`${exercise.exercise_name} duration (minutes)`}
                                value={cardioDraft.durationMinutes}
                                onChange={(e) =>
                                  handleCardioFieldChange(
                                    exercise,
                                    'durationMinutes',
                                    e.target.value
                                  )
                                }
                                placeholder={
                                  exercise.target_duration_minutes
                                    ? String(exercise.target_duration_minutes)
                                    : '20'
                                }
                                className="w-20 px-2 py-1 rounded-lg bg-slate-50/80 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 font-mono text-xs text-center tabular-nums outline-none transition-all"
                              />
                              <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                                min
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                Distance
                              </span>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="0.1"
                                min="0"
                                aria-label={`${exercise.exercise_name} distance (km)`}
                                value={cardioDraft.distanceKm}
                                onChange={(e) =>
                                  handleCardioFieldChange(exercise, 'distanceKm', e.target.value)
                                }
                                placeholder={
                                  exercise.target_distance_km != null
                                    ? normalizeNumberToken(exercise.target_distance_km)
                                    : 'opt'
                                }
                                className="w-20 px-2 py-1 rounded-lg bg-slate-50/80 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 font-mono text-xs text-center tabular-nums outline-none transition-all"
                              />
                              <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                                km
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-0.5 font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                <Heart className="w-3 h-3 text-rose-500 dark:text-rose-400" />
                                Avg HR
                              </span>
                              <input
                                type="number"
                                inputMode="numeric"
                                step="1"
                                min={MIN_HEART_RATE_BPM}
                                max={MAX_HEART_RATE_BPM}
                                aria-label={`${exercise.exercise_name} average heart rate (bpm)`}
                                value={cardioDraft.avgHeartRateBpm}
                                onChange={(e) =>
                                  handleCardioFieldChange(
                                    exercise,
                                    'avgHeartRateBpm',
                                    e.target.value
                                  )
                                }
                                placeholder="opt"
                                className={`w-20 px-2 py-1 rounded-lg bg-slate-50/80 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 border text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 font-mono text-xs text-center tabular-nums outline-none transition-all ${
                                  hasInvalidHr
                                    ? 'border-rose-400 dark:border-rose-600 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                                    : 'border-slate-200 dark:border-slate-700 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20'
                                }`}
                              />
                              <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                                bpm
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5 flex-1 min-w-[160px]">
                              <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex-shrink-0">
                                Intensity
                              </span>
                              <input
                                type="text"
                                aria-label={`${exercise.exercise_name} intensity or notes`}
                                value={cardioDraft.intensity}
                                onChange={(e) =>
                                  handleCardioFieldChange(exercise, 'intensity', e.target.value)
                                }
                                placeholder={
                                  exercise.target_intensity || 'e.g. Zone 2, Incline 12, 5 km/h'
                                }
                                className="w-full px-2.5 py-1 rounded-lg bg-slate-50/80 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/20 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 text-xs outline-none transition-all"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-2">
                              {hasInvalidHr ? (
                                <span className="text-rose-600 dark:text-rose-400 font-semibold">
                                  Avg HR must be {MIN_HEART_RATE_BPM}–{MAX_HEART_RATE_BPM} bpm
                                </span>
                              ) : calorieEstimate.status === 'ok' ? (
                                <span
                                  title={formatCalorieTooltip(calorieEstimate)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono font-bold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200/90 dark:border-orange-800/80 tabular-nums"
                                >
                                  <Flame className="w-3 h-3 text-orange-500 dark:text-orange-400" />
                                  ~{calorieEstimate.calories} kcal
                                  {calorieEstimate.isApproximate && (
                                    <span className="font-sans font-semibold text-[10px] text-orange-600/80 dark:text-orange-400/80">
                                      (approx)
                                    </span>
                                  )}
                                </span>
                              ) : missingWeightOnly ? (
                                <Link
                                  to="/settings"
                                  className="inline-flex items-center gap-1 text-orange-700 dark:text-orange-400 hover:underline font-medium"
                                >
                                  <Flame className="w-3 h-3" />
                                  Set body metrics in Settings to estimate kcal
                                </Link>
                              ) : null}
                            </div>

                            <div className="flex items-center gap-2 text-slate-400 dark:text-slate-500 ml-auto">
                              <span className="hidden sm:inline">Blank = as planned</span>
                              {serializedPreview && (
                                <span
                                  className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400"
                                  title="Saved cardio log value when marked Done"
                                >
                                  {serializedPreview}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })()
                  ) : (
                    <div className="mt-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 pl-0 sm:pl-7 space-y-1.5">
                      {rows.map((row, rowIdx) => (
                        <div key={rowIdx} className="flex items-center gap-2 text-xs">
                          <span className="w-11 font-mono text-[11px] font-semibold text-slate-400 dark:text-slate-500 tabular-nums flex-shrink-0">
                            Set {rowIdx + 1}
                          </span>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              inputMode="decimal"
                              step="any"
                              min="0"
                              aria-label={`${exercise.exercise_name} Set ${rowIdx + 1} weight (kg)`}
                              value={row.weightKg}
                              onChange={(e) =>
                                handleSetFieldChange(exercise, rowIdx, 'weightKg', e.target.value)
                              }
                              placeholder={weightPlaceholder}
                              className="w-20 px-2 py-1 rounded-lg bg-slate-50/80 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 font-mono text-xs text-center tabular-nums outline-none transition-all"
                            />
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                              kg
                            </span>
                          </div>

                          <span className="text-slate-300 dark:text-slate-600 font-bold">×</span>

                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              inputMode="numeric"
                              min="0"
                              aria-label={`${exercise.exercise_name} Set ${rowIdx + 1} reps`}
                              value={row.reps}
                              onChange={(e) =>
                                handleSetFieldChange(exercise, rowIdx, 'reps', e.target.value)
                              }
                              placeholder={repsPlaceholder}
                              className="w-16 px-2 py-1 rounded-lg bg-slate-50/80 dark:bg-slate-800/80 focus:bg-white dark:focus:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 text-slate-900 dark:text-white placeholder-slate-400 dark:placeholder-slate-500 font-mono text-xs text-center tabular-nums outline-none transition-all"
                            />
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                              reps
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveSet(exercise, rowIdx)}
                            disabled={rows.length <= 1}
                            title={
                              rows.length <= 1
                                ? 'At least 1 set is required'
                                : `Remove Set ${rowIdx + 1}`
                            }
                            className={`ml-auto p-1 rounded-md transition-colors ${
                              rows.length <= 1
                                ? 'text-slate-200 dark:text-slate-700 cursor-not-allowed'
                                : 'text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                            }`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      {/* Add Set + Compact Format Preview / Hint */}
                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          onClick={() => handleAddSet(exercise)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                          Add Set
                        </button>

                        <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500">
                          <span className="hidden sm:inline">Blank = as planned</span>
                          <span
                            className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400"
                            title="Saved log value when marked Done"
                          >
                            {serializedPreview}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )
            }

            if (block.type === 'single') {
              return renderExerciseCard(block.exercise, String(block.slotNumber), false)
            }

            const memberIds = block.exercises.map((m) => m.exercise.id)
            const ssDoneCount = memberIds.filter((id) => Boolean(doneMap[id])).length
            const allSsDone = ssDoneCount === memberIds.length
            const firstLabel = block.exercises[0]?.subLabel
            const lastLabel = block.exercises[block.exercises.length - 1]?.subLabel
            const lastMemberRest = block.exercises[block.exercises.length - 1]?.exercise.rest_seconds
            const roundRestLabel = formatRestSeconds(lastMemberRest)

            return (
              <div
                key={block.groupId}
                className={`rounded-3xl border-2 border-l-4 p-2.5 sm:p-3.5 transition-all ${
                  allSsDone
                    ? 'bg-emerald-50/25 dark:bg-emerald-950/10 border-emerald-300/80 dark:border-emerald-800/80 border-l-emerald-500 dark:border-l-emerald-400'
                    : 'bg-indigo-50/35 dark:bg-indigo-950/15 border-indigo-200/90 dark:border-indigo-800/80 border-l-indigo-500 dark:border-l-indigo-400'
                }`}
              >
                {/* Superset Header Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950/90 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700">
                      <Link2 className="w-3 h-3" />
                      Superset {firstLabel}–{lastLabel}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      {ssDoneCount}/{memberIds.length} done
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleToggleSupersetDone(memberIds)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                      allSsDone
                        ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-2xs'
                        : 'bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5 stroke-[3]" />
                    {allSsDone ? 'Superset Done' : 'Mark Superset Done'}
                  </button>
                </div>

                {/* Member Exercise Cards with Visual Connectors */}
                <div>
                  {block.exercises.map((member, mIdx) => (
                    <div key={member.exercise.id}>
                      {renderExerciseCard(member.exercise, member.subLabel, true)}
                      {mIdx < block.exercises.length - 1 && (
                        <SupersetConnector restSeconds={member.exercise.rest_seconds} />
                      )}
                    </div>
                  ))}
                </div>

                {/* Optional Rest Between Rounds */}
                {roundRestLabel && (
                  <div className="mt-2.5 flex items-center justify-center">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold bg-white/90 dark:bg-slate-900/90 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/80">
                      <Clock className="w-3 h-3 text-indigo-500 dark:text-indigo-400" />
                      {lastMemberRest === 0
                        ? 'No rest between rounds'
                        : `${roundRestLabel} rest between rounds`}
                    </span>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Bottom Batch Submit Bar */}
      {dayExercises.length > 0 && (
        <div className="sticky bottom-16 md:bottom-4 z-30 pt-2">
          {submitError && (
            <div className="mb-2 px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold">
              {submitError}
            </div>
          )}

          <div className="rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-lg px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs">
              <span className="font-bold text-slate-800 dark:text-slate-100">
                {doneCount} / {dayExercises.length} exercises marked Done
              </span>
              {isDirty ? (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                  Unsaved changes
                </span>
              ) : submitSuccess ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                  <CheckCircle2 className="w-3 h-3" /> Submitted
                </span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleSubmitWorkout}
              disabled={isSubmitting}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
            >
              {isSubmitting ? (
                <>
                  <div className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-white" />
                  Submitting...
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  Submit Workout
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* In-App Form Tutorial Video Modal */}
      <ExerciseDetailModal
        exerciseId={viewingExercise?.exerciseId ?? null}
        initialExercise={viewingExercise?.initialExercise ?? null}
        autoplay
        onClose={() => setViewingExercise(null)}
      />
    </div>
  )
}
