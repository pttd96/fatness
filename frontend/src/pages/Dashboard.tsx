import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  Dumbbell,
  Edit3,
  Flame,
  Layers,
  Link2,
  Play,
  Plus,
  Settings,
  Sparkles,
  UserPlus,
} from 'lucide-react'
import { api } from '../lib/api'
import { SupersetConnector } from '../components/SupersetConnector'
import { buildDayBlocks, formatRestSeconds } from '../lib/supersets'
import { formatCardioTargetSummary, isCardioExercise } from '../lib/cardioLogParser'
import {
  estimateCardioCaloriesFromLog,
  formatCalorieTooltip,
  sumPlanCardioCalories,
} from '../lib/calorieCalculator'
import { computePlanProgress } from '../lib/planBuilder'
import { useAuth } from '../hooks/useAuth'
import type {
  PlannedExerciseWithDetails,
  SavedPlanSummary,
  WeeklyPlanWithExercises,
} from '../types'

export function Dashboard() {
  const { userProfile } = useAuth()
  const [plan, setPlan] = useState<WeeklyPlanWithExercises | null>(null)
  const [savedPlans, setSavedPlans] = useState<SavedPlanSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadData() {
      try {
        setLoading(true)
        const [currentResult, savedResult] = await Promise.allSettled([
          api.plans.getCurrent(),
          api.savedPlans.list(),
        ])

        if (!cancelled) {
          setPlan(currentResult.status === 'fulfilled' ? currentResult.value || null : null)
          setSavedPlans(
            savedResult.status === 'fulfilled' ? savedResult.value?.items || [] : []
          )
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message || 'Failed to load plan')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadData()
    return () => {
      cancelled = true
    }
  }, [])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500 dark:text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mr-3" />
        Loading your weekly split...
      </div>
    )
  }

  if (!plan) {
    const hasSavedPlans = savedPlans.length > 0

    return (
      <div className="space-y-8 pb-16">
        <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xs p-8 sm:p-12 text-center transition-colors">
          <div className="max-w-xl mx-auto space-y-6">
            <div className="inline-flex p-4 rounded-3xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800/80 shadow-xs">
              <Dumbbell className="w-10 h-10" />
            </div>

            <div className="space-y-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                <Sparkles className="w-3.5 h-3.5 text-emerald-500" /> Welcome to Fatness
              </span>
              <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                No Active Plan For You
              </h2>
              <p className="text-slate-600 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
                {hasSavedPlans ? (
                  <>
                    You don&apos;t have an active plan for this week yet, but you have{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {savedPlans.length} saved {savedPlans.length === 1 ? 'plan' : 'plans'}
                    </strong>{' '}
                    ready in Plan Builder. Pick one to set active, create your own routine, or add
                    a Coach in your profile settings.
                  </>
                ) : (
                  <>
                    You don&apos;t have an active workout plan yet. Head to{' '}
                    <strong className="text-slate-900 dark:text-white">Plan Builder</strong> to
                    create your own routine, or add a{' '}
                    <strong className="text-slate-900 dark:text-white">Coach</strong> in your{' '}
                    <strong className="text-slate-900 dark:text-white">Profile Settings</strong> so
                    they can send plans to your account.
                  </>
                )}
              </p>
            </div>

            {/* Available Saved Plans Preview (when user deleted active plan or received shared/coach plans) */}
            {hasSavedPlans && (
              <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/25 border border-emerald-200/80 dark:border-emerald-800/60 text-left space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                  Ready in Your Plan Builder
                </p>
                <div className="flex flex-wrap gap-2">
                  {savedPlans.slice(0, 3).map((sp) => (
                    <Link
                      key={sp.id}
                      to="/builder"
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/70 hover:border-emerald-400 dark:hover:border-emerald-600 text-xs font-bold text-slate-800 dark:text-slate-200 shadow-2xs transition-colors"
                    >
                      <span className="truncate max-w-[160px]">{sp.name}</span>
                      <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                        {sp.day_count}d · {sp.exercise_count} ex
                      </span>
                    </Link>
                  ))}
                  {savedPlans.length > 3 && (
                    <Link
                      to="/builder"
                      className="inline-flex items-center px-2.5 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      +{savedPlans.length - 3} more
                    </Link>
                  )}
                </div>
              </div>
            )}

            {/* Coach Guidance Card */}
            {userProfile?.coach_by ? (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-left flex items-start gap-3 text-xs sm:text-sm">
                <div className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 flex-shrink-0" />
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    Assigned Coach:
                  </span>{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    {userProfile.coach_by}
                  </span>
                  <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">
                    Any plans your coach sends will appear in Plan Builder for you to review and set
                    active.
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs sm:text-sm">
                <div className="flex items-start gap-3">
                  <UserPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 flex-shrink-0" />
                  <div>
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      Working with a Coach?
                    </span>
                    <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">
                      Add your coach&apos;s email in Profile Settings so they can build and share
                      plans with you.
                    </p>
                  </div>
                </div>
                <Link
                  to="/settings"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 font-bold text-xs border border-slate-200 dark:border-slate-700 transition-colors flex-shrink-0"
                >
                  <Settings className="w-3.5 h-3.5" />
                  Profile Settings
                </Link>
              </div>
            )}

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                to={hasSavedPlans ? '/builder' : '/builder?mode=new'}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
              >
                {hasSavedPlans ? (
                  <>
                    <Layers className="w-4 h-4" />
                    Open Plan Builder
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 stroke-[3]" />
                    Create Your First Plan
                  </>
                )}
              </Link>
              <Link
                to="/exercises"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-sm border border-slate-200 dark:border-slate-700 transition-all"
              >
                <Dumbbell className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Movement Library
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const activeSavedPlan = plan.saved_plan_id
    ? savedPlans.find((sp) => sp.id === plan.saved_plan_id) || null
    : null

  // Group exercises by day_index & day_label
  const daysMap = new Map<number, { label: string; exercises: PlannedExerciseWithDetails[] }>()
  if (plan.exercises) {
    plan.exercises.forEach((ex) => {
      if (!daysMap.has(ex.day_index)) {
        daysMap.set(ex.day_index, { label: ex.day_label, exercises: [] })
      }
      daysMap.get(ex.day_index)!.exercises.push(ex)
    })
  }

  daysMap.forEach((dayData) => {
    dayData.exercises.sort((a, b) => (a.exercise_order || 0) - (b.exercise_order || 0))
  })

  const sortedDays = Array.from(daysMap.entries()).sort(([a], [b]) => a - b)
  const progress = computePlanProgress(plan)
  const weeklyCardioKcal = sumPlanCardioCalories(plan.exercises, userProfile)

  return (
    <div className="space-y-8 pb-16">
      {/* Top Banner / Hero */}
      <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xs p-6 sm:p-8 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
              <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Week of{' '}
              {plan.week_start
                ? new Date(plan.week_start).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  })
                : 'Current Week'}
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              {activeSavedPlan?.name || 'Weekly Training Split'}
            </h1>
            <p className="text-slate-600 dark:text-slate-400 text-sm sm:text-base max-w-xl">
              Split style:{' '}
              <span className="text-emerald-700 dark:text-emerald-400 font-bold uppercase tracking-wider">
                {plan.split_type.replace(/_/g, ' ') || 'Push-Pull-Legs'}
              </span>
              . Track your lifts, reps, and overload week after week.
            </p>
          </div>

          {/* Action Buttons -> Direct to Plan Builder */}
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/builder?mode=edit"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold text-sm transition-all shadow-sm border border-transparent dark:border-slate-700"
            >
              <Edit3 className="w-4 h-4 text-emerald-400" />
              Edit Plan
            </Link>
            <Link
              to="/builder"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold text-sm transition-all border border-slate-200 dark:border-slate-700"
            >
              <Layers className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              Manage Plans
            </Link>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-6 pt-6 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 mb-2 font-medium">
            <span>Weekly Completion</span>
            <div className="flex flex-wrap items-center gap-2">
              {weeklyCardioKcal > 0 && (
                <span
                  title="Estimated total (gross) cardio calories burned from logged heart rate sessions this week"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200/80 dark:border-orange-800/80 tabular-nums"
                >
                  <Flame className="w-3 h-3 text-orange-500 dark:text-orange-400" />
                  ~{weeklyCardioKcal.toLocaleString()} kcal cardio
                </span>
              )}
              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                {progress.logged} / {progress.total} exercises logged ({progress.percent}%)
              </span>
            </div>
          </div>
          <div className="w-full h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden p-0.5 border border-slate-200/60 dark:border-slate-700/60">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-sm font-medium">
          {error}
        </div>
      )}

      {/* Week Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Dumbbell className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            Sessions This Week
          </h2>
          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {sortedDays.length} training days scheduled
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {sortedDays.map(([dayIndex, dayData]) => {
            const completedCount = dayData.exercises.filter(
              (e) => e.status === 'completed' || Boolean(e.logged_at)
            ).length
            const isAllCompleted =
              completedCount === dayData.exercises.length && dayData.exercises.length > 0
            const isPartiallyDone = completedCount > 0 && !isAllCompleted
            const dayBlocks = buildDayBlocks(dayData.exercises)

            return (
              <div
                key={dayIndex}
                className="flex flex-col justify-between rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 hover:shadow-lg transition-all p-5 shadow-xs"
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex-1 min-w-0">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                        Day {dayIndex}
                      </span>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1.5 transition-colors">
                        {dayData.label}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {isAllCompleted ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Done
                        </span>
                      ) : isPartiallyDone ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-800">
                          <Clock className="w-3.5 h-3.5" /> {completedCount}/
                          {dayData.exercises.length}
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-full">
                          {dayData.exercises.length} exercises
                        </span>
                      )}

                      <Link
                        to="/builder?mode=edit"
                        title="Edit plan in Plan Builder"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </div>

                  {/* Read-Only Exercise Preview List (Blocks: Solo + Superset) */}
                  <div className="mb-4 space-y-1.5">
                    {dayData.exercises.length === 0 ? (
                      <div className="text-center py-6 text-xs text-slate-400 dark:text-slate-500 italic">
                        No exercises in this session yet.
                      </div>
                    ) : (
                      dayBlocks.map((block) => {
                        if (block.type === 'single') {
                          const ex = block.exercise
                          const isCompleted = ex.status === 'completed' || Boolean(ex.logged_at)
                          const restBadge = formatRestSeconds(ex.rest_seconds)
                          const cardioCalorieRes =
                            isCardioExercise(ex) && isCompleted && ex.actual_log
                              ? estimateCardioCaloriesFromLog(
                                  ex.actual_log,
                                  userProfile,
                                  ex.target_duration_minutes
                                )
                              : null

                          return (
                            <div
                              key={ex.id}
                              className={`flex items-center justify-between gap-2 py-1.5 px-1.5 rounded-lg border border-transparent ${
                                isCompleted ? 'bg-emerald-50/40 dark:bg-emerald-950/20' : ''
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                {isCompleted ? (
                                  <CheckCircle2
                                    className="w-4 h-4 text-emerald-600 dark:text-emerald-400 fill-emerald-100 dark:fill-emerald-950/80 flex-shrink-0"
                                    aria-label="Completed"
                                  />
                                ) : (
                                  <Circle
                                    className="w-4 h-4 text-slate-300 dark:text-slate-600 flex-shrink-0"
                                    aria-label="Not yet logged"
                                  />
                                )}

                                <span
                                  className={`w-4 text-right font-mono text-[11px] tabular-nums flex-shrink-0 ${
                                    isCompleted
                                      ? 'text-emerald-600/80 dark:text-emerald-400/80'
                                      : 'text-slate-400 dark:text-slate-500'
                                  }`}
                                  title={`Exercise #${block.slotNumber}`}
                                >
                                  {block.slotNumber}.
                                </span>

                                <span
                                  className={`text-[13px] font-medium truncate ${
                                    isCompleted
                                      ? 'text-slate-900 dark:text-slate-100'
                                      : 'text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {ex.exercise_name}
                                </span>
                                {isCardioExercise(ex) && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800 flex-shrink-0">
                                    <Activity className="w-2.5 h-2.5" />
                                    Cardio
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 flex-shrink-0">
                                {cardioCalorieRes?.status === 'ok' && (
                                  <span
                                    title={formatCalorieTooltip(cardioCalorieRes)}
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200/80 dark:border-orange-800/80 tabular-nums"
                                  >
                                    <Flame className="w-2.5 h-2.5 text-orange-500 dark:text-orange-400" />
                                    ~{cardioCalorieRes.calories}
                                  </span>
                                )}
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                  {isCardioExercise(ex)
                                    ? formatCardioTargetSummary(ex)
                                    : `${ex.target_sets}×${ex.target_reps}${
                                        ex.target_weight_kg ? ` · ${ex.target_weight_kg}kg` : ''
                                      }`}
                                  {restBadge ? ` · ${restBadge}` : ''}
                                </span>
                              </div>
                            </div>
                          )
                        }

                        // Superset Block
                        const firstLabel = block.exercises[0]?.subLabel
                        const lastLabel = block.exercises[block.exercises.length - 1]?.subLabel
                        const lastMember = block.exercises[block.exercises.length - 1]?.exercise
                        const roundRestBadge = formatRestSeconds(lastMember?.rest_seconds)

                        return (
                          <div
                            key={block.groupId}
                            className="rounded-2xl border border-l-4 p-2 bg-indigo-50/35 dark:bg-indigo-950/20 border-indigo-200/80 dark:border-indigo-800/70 border-l-indigo-500 dark:border-l-indigo-400"
                          >
                            <div className="flex items-center justify-between gap-2 pb-1.5 mb-1 border-b border-indigo-200/60 dark:border-indigo-800/50">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700">
                                <Link2 className="w-2.5 h-2.5" />
                                Superset {firstLabel}–{lastLabel}
                              </span>
                            </div>

                            <div>
                              {block.exercises.map((member, mIdx) => {
                                const ex = member.exercise
                                const isCompleted =
                                  ex.status === 'completed' || Boolean(ex.logged_at)
                                const cardioCalorieRes =
                                  isCardioExercise(ex) && isCompleted && ex.actual_log
                                    ? estimateCardioCaloriesFromLog(
                                        ex.actual_log,
                                        userProfile,
                                        ex.target_duration_minutes
                                      )
                                    : null
                                return (
                                  <div key={ex.id}>
                                    <div
                                      className={`flex items-center justify-between gap-2 py-1.5 px-1.5 rounded-lg ${
                                        isCompleted ? 'bg-emerald-50/50 dark:bg-emerald-950/25' : ''
                                      }`}
                                    >
                                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                        {isCompleted ? (
                                          <CheckCircle2
                                            className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 fill-emerald-100 dark:fill-emerald-950/80 flex-shrink-0"
                                            aria-label="Completed"
                                          />
                                        ) : (
                                          <Circle
                                            className="w-3.5 h-3.5 text-indigo-300 dark:text-indigo-700 flex-shrink-0"
                                            aria-label="Not yet logged"
                                          />
                                        )}

                                        <span className="px-1.5 py-0.5 rounded bg-indigo-100/90 dark:bg-indigo-950/90 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] font-bold flex-shrink-0">
                                          {member.subLabel}
                                        </span>

                                        <span
                                          className={`text-[13px] font-medium truncate ${
                                            isCompleted
                                              ? 'text-slate-900 dark:text-slate-100'
                                              : 'text-slate-700 dark:text-slate-300'
                                          }`}
                                        >
                                          {ex.exercise_name}
                                        </span>
                                      </div>

                                      <div className="flex items-center gap-1.5 flex-shrink-0">
                                        {cardioCalorieRes?.status === 'ok' && (
                                          <span
                                            title={formatCalorieTooltip(cardioCalorieRes)}
                                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200/80 dark:border-orange-800/80 tabular-nums"
                                          >
                                            <Flame className="w-2.5 h-2.5 text-orange-500 dark:text-orange-400" />
                                            ~{cardioCalorieRes.calories}
                                          </span>
                                        )}
                                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                          {isCardioExercise(ex)
                                            ? formatCardioTargetSummary(ex)
                                            : `${ex.target_sets}×${ex.target_reps}${
                                                ex.target_weight_kg
                                                  ? ` · ${ex.target_weight_kg}kg`
                                                  : ''
                                              }`}
                                        </span>
                                      </div>
                                    </div>

                                    {mIdx < block.exercises.length - 1 && (
                                      <SupersetConnector compact restSeconds={ex.rest_seconds} />
                                    )}
                                  </div>
                                )
                              })}
                            </div>

                            {roundRestBadge && (
                              <div className="mt-1.5 pt-1 border-t border-indigo-200/50 dark:border-indigo-800/40 flex items-center justify-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                <Clock className="w-2.5 h-2.5" />
                                {lastMember?.rest_seconds === 0
                                  ? 'No rest between rounds'
                                  : `${roundRestBadge} rest between rounds`}
                              </div>
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>

                {/* Card CTA */}
                <Link
                  to={`/workout/${dayIndex}`}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-emerald-600 dark:bg-slate-800 dark:hover:bg-emerald-600 text-white font-semibold text-sm transition-all shadow-xs border border-transparent dark:border-slate-700"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {isAllCompleted ? 'Review Workout Log' : 'Start & Log Workout'}
                  <ChevronRight className="w-4 h-4" />
                </Link>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
