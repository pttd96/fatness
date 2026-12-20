import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Dumbbell,
  GripVertical,
  Play,
  Plus,
  Trash2,
  Edit3,
  Check,
  X,
  Layers,
  Sparkles,
  ArrowUpDown,
  Circle,
  Link2,
  Unlink,
} from 'lucide-react'
import { api } from '../lib/api'
import { ExerciseCombobox } from '../components/ExerciseCombobox'
import { SupersetConnector } from '../components/SupersetConnector'
import {
  buildDayBlocks,
  formatRestSeconds,
  linkBlockWithNext,
  moveDayBlock,
  moveMemberInSuperset,
  normalizeDayOrder,
  parseRestSecondsInput,
  ungroupSuperset,
  unlinkExercise,
  updateExerciseRestSeconds,
} from '../lib/supersets'
import {
  formatCardioTargetSummary,
  isCardioExercise,
  parseNonNegativeDecimalInput,
  parsePositiveIntInput,
} from '../lib/cardioLogParser'
import { useAuth } from '../hooks/useAuth'
import { MOCK_EXERCISES } from '../lib/mockData'
import type {
  CreatePlannedExerciseInput,
  Exercise,
  MuscleGroup,
  PlannedExerciseWithDetails,
  WeeklyPlanWithExercises,
} from '../types'

type ModalCategoryFilter = MuscleGroup | 'all' | 'cardio'

const MUSCLE_FILTER_OPTIONS: { label: string; value: ModalCategoryFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Chest', value: 'chest' },
  { label: 'Back', value: 'back' },
  { label: 'Shoulders', value: 'shoulders' },
  { label: 'Legs', value: 'legs' },
  { label: 'Arms', value: 'arms' },
  { label: 'Core', value: 'core' },
  { label: 'Cardio', value: 'cardio' },
]

export function Dashboard() {
  const { userProfile } = useAuth()
  const [plan, setPlan] = useState<WeeklyPlanWithExercises | null>(null)
  const [catalog, setCatalog] = useState<Exercise[]>(MOCK_EXERCISES)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Edit Mode state
  const [isEditing, setIsEditing] = useState(false)
  const [savingPlan, setSavingPlan] = useState(false)

  // Drag and Drop reordering state (operates on blocks so supersets never split)
  const [draggedBlock, setDraggedBlock] = useState<{ dayIndex: number; blockIndex: number } | null>(null)
  const [dragOverBlock, setDragOverBlock] = useState<{ dayIndex: number; blockIndex: number } | null>(null)

  // Add Exercise Modal state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [targetDay, setTargetDay] = useState<{ dayIndex: number; dayLabel: string } | null>(null)
  const [modalExerciseId, setModalExerciseId] = useState('')
  const [modalSets, setModalSets] = useState(3)
  const [modalReps, setModalReps] = useState('8-10')
  const [modalWeight, setModalWeight] = useState(50)
  const [modalDurationMinutes, setModalDurationMinutes] = useState('20')
  const [modalDistanceKm, setModalDistanceKm] = useState('')
  const [modalIntensity, setModalIntensity] = useState('')
  const [modalRestSeconds, setModalRestSeconds] = useState('')
  const [modalNotes, setModalNotes] = useState('')
  const [modalMuscle, setModalMuscle] = useState<ModalCategoryFilter>('all')

  useEffect(() => {
    async function loadData() {
      try {
        setLoading(true)
        // 1. Load exercise catalog
        try {
          const catalogData = await api.exercises.list()
          if (catalogData && catalogData.length > 0) {
            setCatalog(catalogData)
          }
        } catch {
          // Fall back to MOCK_EXERCISES
        }

        // 2. Load current plan
        try {
          const data = await api.plans.getCurrent()
          setPlan(data || null)
        } catch {
          setPlan(null)
        }
      } catch (err: any) {
        setError(err.message || 'Failed to load plan')
      } finally {
        setLoading(false)
      }
    }

    loadData()
  }, [])

  const showNotice = (msg: string) => {
    setNotice(msg)
    setTimeout(() => setNotice(null), 3000)
  }

  // Persist full plan changes to backend (used for Add/Remove/Day Label edits)
  const persistPlan = async (updatedPlan: WeeklyPlanWithExercises, msg?: string) => {
    setSavingPlan(true)
    setError(null)
    try {
      // Normalize each day's exercises so supersets are contiguous and <2 member groups dissolve
      const byDay = new Map<number, PlannedExerciseWithDetails[]>()
      for (const ex of updatedPlan.exercises) {
        const list = byDay.get(ex.day_index) || []
        list.push(ex)
        byDay.set(ex.day_index, list)
      }

      const formattedExercises: CreatePlannedExerciseInput[] = []
      Array.from(byDay.entries())
        .sort(([a], [b]) => a - b)
        .forEach(([, dayList]) => {
          const normalized = normalizeDayOrder(dayList)
          normalized.forEach((ex, idx) => {
            formattedExercises.push({
              exercise_id: ex.exercise_id,
              day_label: ex.day_label,
              day_index: ex.day_index,
              exercise_order: idx + 1,
              target_sets: ex.target_sets,
              target_reps: ex.target_reps,
              target_weight_kg: ex.target_weight_kg,
              target_duration_minutes: ex.target_duration_minutes ?? null,
              target_distance_km: ex.target_distance_km ?? null,
              target_intensity: ex.target_intensity ?? null,
              coaching_notes: ex.coaching_notes,
              actual_log: ex.actual_log,
              superset_group: ex.superset_group ?? null,
              rest_seconds: ex.rest_seconds ?? null,
            })
          })
        })

      const savedResult = await api.plans.create({
        week_start: updatedPlan.week_start,
        split_type: updatedPlan.split_type,
        exercises: formattedExercises,
      })
      setPlan(savedResult)
      try {
        localStorage.setItem('fatness_current_plan', JSON.stringify(savedResult))
      } catch {}
      if (msg) showNotice(msg)
    } catch (err: any) {
      console.warn('Persist to backend failed:', err)
      try {
        localStorage.setItem('fatness_current_plan', JSON.stringify(updatedPlan))
      } catch {}
      if (msg) showNotice(msg)
    } finally {
      setSavingPlan(false)
    }
  }

  // Atomically persist order, superset_group, and rest_seconds for a single day without touching logs
  const persistDayStructure = async (
    dayIndex: number,
    nextDayExercises: PlannedExerciseWithDetails[],
    noticeMsg?: string
  ) => {
    if (!plan) return
    const normalizedDay = normalizeDayOrder(nextDayExercises)
    const otherExercises = plan.exercises.filter((e) => e.day_index !== dayIndex)
    const allUpdatedExercises = [...otherExercises, ...normalizedDay].sort((a, b) => {
      if (a.day_index !== b.day_index) return a.day_index - b.day_index
      return (a.exercise_order || 0) - (b.exercise_order || 0)
    })

    const updatedPlan: WeeklyPlanWithExercises = {
      ...plan,
      exercises: allUpdatedExercises,
    }

    setPlan(updatedPlan)

    const items = normalizedDay.map((ex) => ({
      id: ex.id,
      exercise_order: ex.exercise_order,
      superset_group: ex.superset_group ?? null,
      rest_seconds: ex.rest_seconds ?? null,
    }))

    try {
      const savedResult = await api.plans.reorder(plan.id, items)
      setPlan(savedResult)
      try {
        localStorage.setItem('fatness_current_plan', JSON.stringify(savedResult))
      } catch {}
      if (noticeMsg) showNotice(noticeMsg)
    } catch (err) {
      console.warn('Backend reorder/superset update failed, keeping local changes:', err)
      try {
        localStorage.setItem('fatness_current_plan', JSON.stringify(updatedPlan))
      } catch {}
      if (noticeMsg) showNotice(noticeMsg)
    }
  }

  const getSortedDayExercises = (dayIndex: number): PlannedExerciseWithDetails[] => {
    if (!plan) return []
    return plan.exercises
      .filter((e) => e.day_index === dayIndex)
      .slice()
      .sort((a, b) => (a.exercise_order || 0) - (b.exercise_order || 0))
  }

  // Move entire block (solo exercise OR whole superset) within a day
  const handleMoveBlock = async (dayIndex: number, fromBlockIdx: number, toBlockIdx: number) => {
    const dayExercises = getSortedDayExercises(dayIndex)
    if (fromBlockIdx === toBlockIdx) return
    const nextDay = moveDayBlock(dayExercises, fromBlockIdx, toBlockIdx)
    await persistDayStructure(
      dayIndex,
      nextDay,
      `Reordered exercises in ${dayExercises[0]?.day_label || `Day ${dayIndex}`}`
    )
  }

  // Reorder members inside a superset
  const handleMoveSupersetMember = async (
    dayIndex: number,
    groupId: string,
    fromMemberIdx: number,
    toMemberIdx: number
  ) => {
    const dayExercises = getSortedDayExercises(dayIndex)
    const nextDay = moveMemberInSuperset(dayExercises, groupId, fromMemberIdx, toMemberIdx)
    await persistDayStructure(dayIndex, nextDay, 'Updated superset exercise order')
  }

  // Link a block with the block right below it into a superset
  const handleLinkBlockWithNext = async (dayIndex: number, blockIndex: number) => {
    const dayExercises = getSortedDayExercises(dayIndex)
    const nextDay = linkBlockWithNext(dayExercises, blockIndex)
    await persistDayStructure(dayIndex, nextDay, 'Grouped exercises into superset')
  }

  // Unlink a single exercise from its superset
  const handleUnlinkExercise = async (dayIndex: number, exerciseId: string) => {
    const dayExercises = getSortedDayExercises(dayIndex)
    const nextDay = unlinkExercise(dayExercises, exerciseId)
    await persistDayStructure(dayIndex, nextDay, 'Removed exercise from superset')
  }

  // Ungroup an entire superset
  const handleUngroupSuperset = async (dayIndex: number, groupId: string) => {
    const dayExercises = getSortedDayExercises(dayIndex)
    const nextDay = ungroupSuperset(dayExercises, groupId)
    await persistDayStructure(dayIndex, nextDay, 'Ungrouped superset')
  }

  // Update rest_seconds for any exercise (solo or superset member)
  const handleUpdateRestSeconds = async (
    dayIndex: number,
    exerciseId: string,
    restSeconds: number | null
  ) => {
    const dayExercises = getSortedDayExercises(dayIndex)
    const nextDay = updateExerciseRestSeconds(dayExercises, exerciseId, restSeconds)
    await persistDayStructure(dayIndex, nextDay)
  }

  // HTML5 Drag and drop handlers (block-level so supersets never split)
  const handleBlockDragStart = (e: React.DragEvent, dayIndex: number, blockIndex: number) => {
    e.dataTransfer.setData('text/plain', `${dayIndex}:${blockIndex}`)
    e.dataTransfer.effectAllowed = 'move'
    setDraggedBlock({ dayIndex, blockIndex })
  }

  const handleBlockDragOver = (e: React.DragEvent, dayIndex: number, blockIndex: number) => {
    e.preventDefault()
    if (!draggedBlock || draggedBlock.dayIndex !== dayIndex) return
    if (dragOverBlock?.dayIndex !== dayIndex || dragOverBlock?.blockIndex !== blockIndex) {
      setDragOverBlock({ dayIndex, blockIndex })
    }
  }

  const handleBlockDragEnd = () => {
    setDraggedBlock(null)
    setDragOverBlock(null)
  }

  const handleBlockDrop = async (e: React.DragEvent, targetDayIndex: number, targetBlockIndex: number) => {
    e.preventDefault()
    if (!draggedBlock || draggedBlock.dayIndex !== targetDayIndex) return
    const from = draggedBlock.blockIndex
    const to = targetBlockIndex
    setDraggedBlock(null)
    setDragOverBlock(null)
    if (from !== to) {
      await handleMoveBlock(targetDayIndex, from, to)
    }
  }

  // Remove exercise from plan
  const handleRemoveExercise = async (exerciseId: string) => {
    if (!plan) return
    const targetEx = plan.exercises.find((e) => e.id === exerciseId)
    const remaining = plan.exercises.filter((e) => e.id !== exerciseId)
    const normalizedRemaining = targetEx
      ? [
          ...remaining.filter((e) => e.day_index !== targetEx.day_index),
          ...normalizeDayOrder(remaining.filter((e) => e.day_index === targetEx.day_index)),
        ]
      : remaining
    const updatedPlan = { ...plan, exercises: normalizedRemaining }
    setPlan(updatedPlan)
    await persistPlan(updatedPlan, `Removed "${targetEx?.exercise_name || 'exercise'}" from plan`)
  }

  // Open Add Exercise Modal
  const handleOpenAddModal = (dayIndex: number, dayLabel: string) => {
    const firstEx = catalog[0] || MOCK_EXERCISES[0]
    setTargetDay({ dayIndex, dayLabel })
    setModalExerciseId(firstEx.id)
    setModalSets(3)
    setModalReps('8-10')
    setModalWeight(50)
    setModalDurationMinutes('20')
    setModalDistanceKm('')
    setModalIntensity('')
    setModalRestSeconds('')
    setModalNotes('')
    setModalMuscle('all')
    setIsAddModalOpen(true)
  }

  // Submit Add Exercise
  const handleAddExerciseSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!plan || !targetDay) return

    const chosenEx = catalog.find((c) => c.id === modalExerciseId) || catalog[0] || MOCK_EXERCISES[0]
    const dayExercisesCount = plan.exercises.filter((e) => e.day_index === targetDay.dayIndex).length
    const isCardio = isCardioExercise(chosenEx)

    const newExercise: PlannedExerciseWithDetails = {
      id: `pe-${Date.now()}`,
      weekly_plan_id: plan.id,
      exercise_id: chosenEx.id,
      day_label: targetDay.dayLabel,
      day_index: targetDay.dayIndex,
      exercise_order: dayExercisesCount + 1,
      target_sets: isCardio ? null : modalSets,
      target_reps: isCardio ? null : modalReps,
      target_weight_kg: isCardio ? null : modalWeight,
      target_duration_minutes: isCardio ? parsePositiveIntInput(modalDurationMinutes) : null,
      target_distance_km: isCardio ? parseNonNegativeDecimalInput(modalDistanceKm) : null,
      target_intensity: isCardio && modalIntensity.trim() ? modalIntensity.trim() : null,
      coaching_notes: modalNotes.trim() ? modalNotes.trim() : null,
      actual_log: null,
      logged_at: null,
      status: 'active',
      superset_group: null,
      rest_seconds: parseRestSecondsInput(modalRestSeconds),
      exercise_name: chosenEx.name,
      exercise_type: chosenEx.exercise_type || 'strength',
      muscle_group: chosenEx.muscle_group,
      youtube_url: chosenEx.youtube_url || null,
    }

    const updatedExercises = [...plan.exercises, newExercise]
    const updatedPlan = { ...plan, exercises: updatedExercises }
    setPlan(updatedPlan)
    setIsAddModalOpen(false)

    await persistPlan(updatedPlan, `Added "${chosenEx.name}" to Day ${targetDay.dayIndex}`)
  }

  // Update Day Label inline
  const handleDayLabelChange = (dayIndex: number, newLabel: string) => {
    if (!plan) return
    const updatedExercises = plan.exercises.map((e) =>
      e.day_index === dayIndex ? { ...e, day_label: newLabel } : e
    )
    const updatedPlan = { ...plan, exercises: updatedExercises }
    setPlan(updatedPlan)
  }

  // Add a new training day
  const handleAddNewDay = () => {
    if (!plan) return
    const currentMax = plan.exercises.reduce((max, e) => Math.max(max, e.day_index), 0)
    const nextDayIndex = currentMax + 1
    handleOpenAddModal(nextDayIndex, `Day ${nextDayIndex} (New Session)`)
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-500 dark:text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mr-3" />
        Loading your weekly split...
      </div>
    )
  }

  if (!plan) {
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
                No Active Workout Plan
              </h2>
              <p className="text-slate-600 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
                You don't have an active training routine yet. Create your own custom routine with our Plan Builder or choose from proven templates like Push-Pull-Legs, Upper-Lower, and Bro Split.
              </p>
            </div>

            {userProfile?.coach_by && (
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-left flex items-start gap-3 text-xs sm:text-sm">
                <div className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 flex-shrink-0" />
                <div>
                  <span className="font-bold text-slate-800 dark:text-slate-200">Assigned Coach:</span>{' '}
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{userProfile.coach_by}</span>
                  <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">
                    Your coach can design and assign weekly training routines directly to your account.
                  </p>
                </div>
              </div>
            )}

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                to="/builder"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
              >
                <Plus className="w-4 h-4 stroke-[3]" />
                Build Your Workout Plan
              </Link>
              <Link
                to="/exercises"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-sm border border-slate-200 dark:border-slate-700 transition-all"
              >
                <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                Movement Library
              </Link>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // Group exercises by day_index & day_label
  const daysMap = new Map<number, { label: string; exercises: PlannedExerciseWithDetails[] }>()
  if (plan?.exercises) {
    plan.exercises.forEach((ex) => {
      if (!daysMap.has(ex.day_index)) {
        daysMap.set(ex.day_index, { label: ex.day_label, exercises: [] })
      }
      daysMap.get(ex.day_index)!.exercises.push(ex)
    })
  }

  // Ensure exercises within each day are sorted by exercise_order ASC
  daysMap.forEach((dayData) => {
    dayData.exercises.sort((a, b) => (a.exercise_order || 0) - (b.exercise_order || 0))
  })

  const sortedDays = Array.from(daysMap.entries()).sort(([a], [b]) => a - b)
  const totalExercises = plan?.exercises.length || 0
  const loggedExercises = plan?.exercises.filter((e) => e.status === 'completed' || Boolean(e.logged_at)).length || 0
  const progressPercent = totalExercises > 0 ? Math.round((loggedExercises / totalExercises) * 100) : 0

  return (
    <div className="space-y-8 pb-16">
      {/* Top Banner / Hero */}
      <div className="relative overflow-hidden rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xs p-6 sm:p-8 transition-colors">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
              <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Week of {plan?.week_start ? new Date(plan.week_start).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Current Week'}
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Weekly Training Split
            </h1>
            <p className="text-slate-600 dark:text-slate-400 text-sm sm:text-base max-w-xl">
              Split style: <span className="text-emerald-700 dark:text-emerald-400 font-bold uppercase tracking-wider">{plan?.split_type.replace(/_/g, ' ') || 'Push-Pull-Legs'}</span>. Track your lifts, reps, and overload week after week.
            </p>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-3">
            {isEditing ? (
              <>
                <button
                  type="button"
                  onClick={handleAddNewDay}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-sm transition-all border border-slate-300 dark:border-slate-700 shadow-xs"
                >
                  <Plus className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  Add Training Day
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (plan) await persistPlan(plan)
                    setIsEditing(false)
                  }}
                  disabled={savingPlan}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm transition-all shadow-md shadow-emerald-600/20"
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                  {savingPlan ? 'Saving...' : 'Done Editing'}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-800 dark:hover:bg-slate-700 text-white font-semibold text-sm transition-all shadow-sm border border-transparent dark:border-slate-700"
                >
                  <Edit3 className="w-4 h-4 text-emerald-400" />
                  Edit Plan
                </button>
                <Link
                  to="/builder"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold text-sm transition-all border border-slate-200 dark:border-slate-700"
                >
                  <Layers className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                  New Split
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-6 pt-6 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400 mb-2 font-medium">
            <span>Weekly Completion</span>
            <span className="font-bold text-emerald-700 dark:text-emerald-400">
              {loggedExercises} / {totalExercises} exercises logged ({progressPercent}%)
            </span>
          </div>
          <div className="w-full h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden p-0.5 border border-slate-200/60 dark:border-slate-700/60">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* Editing Mode Banner */}
      {isEditing && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-4 text-emerald-900 dark:text-emerald-200 text-sm">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
            <div>
              <p className="font-bold">Edit Mode Active</p>
              <p className="text-xs text-emerald-700 dark:text-emerald-400">
                Drag &amp; drop or use arrows to reorder, click the link icon to group exercises into a superset, set optional rest times, or click &ldquo;+ Add Exercise&rdquo;.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              if (plan) await persistPlan(plan)
              setIsEditing(false)
            }}
            className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-xs flex-shrink-0"
          >
            Done
          </button>
        </div>
      )}

      {/* Notice Toast */}
      {notice && (
        <div className="p-3.5 rounded-2xl bg-emerald-600 text-white text-sm font-semibold flex items-center gap-2 shadow-lg animate-in fade-in slide-in-from-top-2 duration-200">
          <CheckCircle2 className="w-4 h-4" />
          {notice}
        </div>
      )}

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
            const completedCount = dayData.exercises.filter((e) => e.status === 'completed' || Boolean(e.logged_at)).length
            const isAllCompleted = completedCount === dayData.exercises.length && dayData.exercises.length > 0
            const isPartiallyDone = completedCount > 0 && !isAllCompleted

            return (
              <div
                key={dayIndex}
                className={`flex flex-col justify-between rounded-3xl bg-white dark:bg-slate-900 border transition-all p-5 shadow-xs ${
                  isEditing
                    ? 'border-emerald-300 dark:border-emerald-700/80 ring-2 ring-emerald-500/10'
                    : 'border-slate-200/90 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 hover:shadow-lg'
                }`}
              >
                <div>
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                        Day {dayIndex}
                      </span>
                      {isEditing ? (
                        <input
                          type="text"
                          value={dayData.label}
                          onChange={(e) => handleDayLabelChange(dayIndex, e.target.value)}
                          onBlur={() => plan && persistPlan(plan)}
                          placeholder="Session Name"
                          className="mt-2 text-base font-bold text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-1 w-full focus:border-emerald-500 outline-none"
                        />
                      ) : (
                        <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1.5 transition-colors">
                          {dayData.label}
                        </h3>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="flex items-center gap-2">
                        {isAllCompleted ? (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-800">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Done
                          </span>
                        ) : isPartiallyDone ? (
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-800">
                            <Clock className="w-3.5 h-3.5" /> {completedCount}/{dayData.exercises.length}
                          </span>
                        ) : (
                          <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-full">
                            {dayData.exercises.length} exercises
                          </span>
                        )}

                        {/* Quick Edit/Reorder Button */}
                        <button
                          type="button"
                          onClick={() => setIsEditing(true)}
                          title="Edit & reorder session"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <ArrowUpDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Exercise Preview List (Blocks: Solo + Superset) */}
                  <div className={`mb-4 ${isEditing ? 'space-y-2' : 'space-y-1.5'}`}>
                    {dayData.exercises.length === 0 ? (
                      <div className="text-center py-6 text-xs text-slate-400 dark:text-slate-500 italic">
                        No exercises in this session. Click "+ Add Exercise" below.
                      </div>
                    ) : (
                      (() => {
                        const dayBlocks = buildDayBlocks(dayData.exercises)
                        return dayBlocks.map((block, bIdx) => {
                          const isBeingDragged =
                            draggedBlock?.dayIndex === dayIndex && draggedBlock?.blockIndex === bIdx
                          const isDragOver =
                            dragOverBlock?.dayIndex === dayIndex && dragOverBlock?.blockIndex === bIdx

                          if (block.type === 'single') {
                            const ex = block.exercise
                            const isCompleted = ex.status === 'completed' || Boolean(ex.logged_at)
                            const restBadge = formatRestSeconds(ex.rest_seconds)

                            return (
                              <div
                                key={ex.id}
                                draggable={isEditing}
                                onDragStart={(e) => handleBlockDragStart(e, dayIndex, bIdx)}
                                onDragOver={(e) => handleBlockDragOver(e, dayIndex, bIdx)}
                                onDrop={(e) => handleBlockDrop(e, dayIndex, bIdx)}
                                onDragEnd={handleBlockDragEnd}
                                className={`transition-colors ${
                                  isEditing
                                    ? `px-2 py-2 rounded-xl border space-y-1.5 ${
                                        isBeingDragged
                                          ? 'opacity-40 bg-slate-100 dark:bg-slate-800 border-dashed border-emerald-500'
                                          : isDragOver
                                          ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-500 ring-2 ring-emerald-500/20'
                                          : 'bg-slate-50/80 dark:bg-slate-800/50 border-slate-200/70 dark:border-slate-700/70'
                                      }`
                                    : `flex items-center justify-between gap-2 py-1.5 px-1.5 rounded-lg border border-transparent ${
                                        isCompleted
                                          ? 'bg-emerald-50/40 dark:bg-emerald-950/20'
                                          : ''
                                      }`
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 w-full">
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    {isEditing && (
                                      <span
                                        className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
                                        title="Drag to reorder"
                                      >
                                        <GripVertical className="w-3.5 h-3.5" />
                                      </span>
                                    )}

                                    {!isEditing ? (
                                      isCompleted ? (
                                        <CheckCircle2
                                          className="w-4 h-4 text-emerald-600 dark:text-emerald-400 fill-emerald-100 dark:fill-emerald-950/80 flex-shrink-0"
                                          aria-label="Completed"
                                        />
                                      ) : (
                                        <Circle
                                          className="w-4 h-4 text-slate-300 dark:text-slate-600 flex-shrink-0"
                                          aria-label="Not yet logged"
                                        />
                                      )
                                    ) : (
                                      <div
                                        className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                                          isCompleted
                                            ? 'bg-emerald-500'
                                            : 'bg-slate-300 dark:bg-slate-600'
                                        }`}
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
                                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                      {isCardioExercise(ex)
                                        ? formatCardioTargetSummary(ex)
                                        : `${ex.target_sets}×${ex.target_reps}${
                                            ex.target_weight_kg ? ` · ${ex.target_weight_kg}kg` : ''
                                          }`}
                                      {!isEditing && restBadge ? ` · ${restBadge}` : ''}
                                    </span>

                                    {isEditing && (
                                      <div className="flex items-center gap-0.5 ml-1">
                                        {bIdx < dayBlocks.length - 1 && (
                                          <button
                                            type="button"
                                            onClick={() => handleLinkBlockWithNext(dayIndex, bIdx)}
                                            title="Group into superset with next exercise"
                                            className="p-1 rounded-lg text-indigo-500 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors"
                                          >
                                            <Link2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => handleMoveBlock(dayIndex, bIdx, bIdx - 1)}
                                          disabled={bIdx === 0}
                                          title="Move up"
                                          className={`p-1 rounded-lg transition-colors ${
                                            bIdx === 0
                                              ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                              : 'text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                          }`}
                                        >
                                          <ChevronUp className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleMoveBlock(dayIndex, bIdx, bIdx + 1)}
                                          disabled={bIdx === dayBlocks.length - 1}
                                          title="Move down"
                                          className={`p-1 rounded-lg transition-colors ${
                                            bIdx === dayBlocks.length - 1
                                              ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                              : 'text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                          }`}
                                        >
                                          <ChevronDown className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleRemoveExercise(ex.id)}
                                          title="Remove exercise from session"
                                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors ml-0.5"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {isEditing && (
                                  <div className="flex items-center justify-end gap-1.5 pl-6 text-[11px]">
                                    <Clock className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                                    <span className="text-slate-500 dark:text-slate-400 font-medium">
                                      Rest:
                                    </span>
                                    <input
                                      type="number"
                                      min="0"
                                      step="5"
                                      inputMode="numeric"
                                      defaultValue={ex.rest_seconds ?? ''}
                                      key={`${ex.id}-rest-${ex.rest_seconds ?? 'none'}`}
                                      onBlur={(e) => {
                                        const nextVal = parseRestSecondsInput(e.target.value)
                                        if (nextVal !== (ex.rest_seconds ?? null)) {
                                          handleUpdateRestSeconds(dayIndex, ex.id, nextVal)
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') e.currentTarget.blur()
                                      }}
                                      placeholder="opt"
                                      aria-label={`${ex.exercise_name} rest seconds`}
                                      className="w-12 px-1.5 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center font-mono text-[11px] font-bold text-slate-800 dark:text-white placeholder-slate-400 focus:border-emerald-500 outline-none"
                                    />
                                    <span className="text-slate-400 dark:text-slate-500">s</span>
                                  </div>
                                )}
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
                              draggable={isEditing}
                              onDragStart={(e) => handleBlockDragStart(e, dayIndex, bIdx)}
                              onDragOver={(e) => handleBlockDragOver(e, dayIndex, bIdx)}
                              onDrop={(e) => handleBlockDrop(e, dayIndex, bIdx)}
                              onDragEnd={handleBlockDragEnd}
                              className={`rounded-2xl border border-l-4 p-2 transition-all ${
                                isBeingDragged
                                  ? 'opacity-40 bg-indigo-50/50 dark:bg-indigo-950/30 border-dashed border-indigo-500'
                                  : isDragOver
                                  ? 'bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-500 ring-2 ring-indigo-500/20 border-l-indigo-500'
                                  : 'bg-indigo-50/35 dark:bg-indigo-950/20 border-indigo-200/80 dark:border-indigo-800/70 border-l-indigo-500 dark:border-l-indigo-400'
                              }`}
                            >
                              {/* Superset Header */}
                              <div className="flex items-center justify-between gap-2 pb-1.5 mb-1 border-b border-indigo-200/60 dark:border-indigo-800/50">
                                <div className="flex items-center gap-1.5">
                                  {isEditing && (
                                    <span
                                      className="cursor-grab active:cursor-grabbing text-indigo-400 hover:text-indigo-600 dark:text-indigo-400"
                                      title="Drag entire superset"
                                    >
                                      <GripVertical className="w-3.5 h-3.5" />
                                    </span>
                                  )}
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700">
                                    <Link2 className="w-2.5 h-2.5" />
                                    Superset {firstLabel}–{lastLabel}
                                  </span>
                                </div>

                                {isEditing && (
                                  <div className="flex items-center gap-0.5">
                                    {bIdx < dayBlocks.length - 1 && (
                                      <button
                                        type="button"
                                        onClick={() => handleLinkBlockWithNext(dayIndex, bIdx)}
                                        title="Add next exercise to this superset"
                                        className="px-1.5 py-0.5 rounded-md text-[10px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
                                      >
                                        + Next
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleMoveBlock(dayIndex, bIdx, bIdx - 1)}
                                      disabled={bIdx === 0}
                                      title="Move superset up"
                                      className={`p-1 rounded-md transition-colors ${
                                        bIdx === 0
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'
                                      }`}
                                    >
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleMoveBlock(dayIndex, bIdx, bIdx + 1)}
                                      disabled={bIdx === dayBlocks.length - 1}
                                      title="Move superset down"
                                      className={`p-1 rounded-md transition-colors ${
                                        bIdx === dayBlocks.length - 1
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'
                                      }`}
                                    >
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleUngroupSuperset(dayIndex, block.groupId)}
                                      title="Ungroup entire superset"
                                      className="p-1 rounded-md text-slate-400 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors"
                                    >
                                      <Unlink className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>

                              {/* Superset Members */}
                              <div>
                                {block.exercises.map((member, mIdx) => {
                                  const ex = member.exercise
                                  const isCompleted = ex.status === 'completed' || Boolean(ex.logged_at)
                                  return (
                                    <div key={ex.id}>
                                      <div
                                        className={`flex items-center justify-between gap-2 py-1.5 px-1.5 rounded-lg ${
                                          isEditing
                                            ? 'bg-white/90 dark:bg-slate-900/80 border border-indigo-100 dark:border-indigo-900/60'
                                            : isCompleted
                                            ? 'bg-emerald-50/50 dark:bg-emerald-950/25'
                                            : ''
                                        }`}
                                      >
                                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                          {!isEditing &&
                                            (isCompleted ? (
                                              <CheckCircle2
                                                className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 fill-emerald-100 dark:fill-emerald-950/80 flex-shrink-0"
                                                aria-label="Completed"
                                              />
                                            ) : (
                                              <Circle
                                                className="w-3.5 h-3.5 text-indigo-300 dark:text-indigo-700 flex-shrink-0"
                                                aria-label="Not yet logged"
                                              />
                                            ))}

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

                                        <div className="flex items-center gap-1 flex-shrink-0">
                                          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                            {isCardioExercise(ex)
                                              ? formatCardioTargetSummary(ex)
                                              : `${ex.target_sets}×${ex.target_reps}${
                                                  ex.target_weight_kg
                                                    ? ` · ${ex.target_weight_kg}kg`
                                                    : ''
                                                }`}
                                          </span>

                                          {isEditing && (
                                            <div className="flex items-center gap-0.5 ml-0.5">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleMoveSupersetMember(
                                                    dayIndex,
                                                    block.groupId,
                                                    mIdx,
                                                    mIdx - 1
                                                  )
                                                }
                                                disabled={mIdx === 0}
                                                title="Move up inside superset"
                                                className={`p-0.5 rounded transition-colors ${
                                                  mIdx === 0
                                                    ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                                    : 'text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400'
                                                }`}
                                              >
                                                <ChevronUp className="w-3 h-3" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleMoveSupersetMember(
                                                    dayIndex,
                                                    block.groupId,
                                                    mIdx,
                                                    mIdx + 1
                                                  )
                                                }
                                                disabled={mIdx === block.exercises.length - 1}
                                                title="Move down inside superset"
                                                className={`p-0.5 rounded transition-colors ${
                                                  mIdx === block.exercises.length - 1
                                                    ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                                    : 'text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400'
                                                }`}
                                              >
                                                <ChevronDown className="w-3 h-3" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleUnlinkExercise(dayIndex, ex.id)}
                                                title="Remove from superset"
                                                className="p-0.5 rounded text-slate-400 hover:text-amber-600 dark:hover:text-amber-400"
                                              >
                                                <Unlink className="w-3 h-3" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => handleRemoveExercise(ex.id)}
                                                title="Delete exercise"
                                                className="p-0.5 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                                              >
                                                <Trash2 className="w-3 h-3" />
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                      </div>

                                      {mIdx < block.exercises.length - 1 && (
                                        <SupersetConnector
                                          compact
                                          editable={isEditing}
                                          restSeconds={ex.rest_seconds}
                                          onChangeRest={(secs) =>
                                            handleUpdateRestSeconds(dayIndex, ex.id, secs)
                                          }
                                        />
                                      )}
                                    </div>
                                  )
                                })}
                              </div>

                              {/* Optional Round-End Rest (last member's rest_seconds) */}
                              {isEditing && lastMember ? (
                                <div className="mt-1.5 pt-1.5 border-t border-indigo-200/50 dark:border-indigo-800/40 flex items-center justify-end gap-1.5 text-[11px]">
                                  <Clock className="w-3 h-3 text-indigo-400" />
                                  <span className="text-indigo-700 dark:text-indigo-300 font-medium">
                                    Rest after round:
                                  </span>
                                  <input
                                    type="number"
                                    min="0"
                                    step="5"
                                    inputMode="numeric"
                                    defaultValue={lastMember.rest_seconds ?? ''}
                                    key={`${lastMember.id}-roundrest-${lastMember.rest_seconds ?? 'none'}`}
                                    onBlur={(e) => {
                                      const nextVal = parseRestSecondsInput(e.target.value)
                                      if (nextVal !== (lastMember.rest_seconds ?? null)) {
                                        handleUpdateRestSeconds(dayIndex, lastMember.id, nextVal)
                                      }
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') e.currentTarget.blur()
                                    }}
                                    placeholder="opt"
                                    aria-label="Rest between superset rounds (seconds)"
                                    className="w-12 px-1.5 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-indigo-200 dark:border-slate-700 text-center font-mono text-[11px] font-bold text-slate-800 dark:text-white placeholder-slate-400 focus:border-indigo-500 outline-none"
                                  />
                                  <span className="text-slate-400 dark:text-slate-500">s</span>
                                </div>
                              ) : (
                                roundRestBadge && (
                                  <div className="mt-1.5 pt-1 border-t border-indigo-200/50 dark:border-indigo-800/40 flex items-center justify-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                    <Clock className="w-2.5 h-2.5" />
                                    {lastMember?.rest_seconds === 0
                                      ? 'No rest between rounds'
                                      : `${roundRestBadge} rest between rounds`}
                                  </div>
                                )
                              )}
                            </div>
                          )
                        })
                      })()
                    )}
                  </div>
                </div>

                {/* Card CTA: Edit Mode vs Normal Mode */}
                {isEditing ? (
                  <button
                    type="button"
                    onClick={() => handleOpenAddModal(dayIndex, dayData.label)}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-xs transition-all shadow-2xs"
                  >
                    <Plus className="w-4 h-4 stroke-[3]" />
                    Add Exercise to Day {dayIndex}
                  </button>
                ) : (
                  <Link
                    to={`/workout/${dayIndex}`}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-emerald-600 dark:bg-slate-800 dark:hover:bg-emerald-600 text-white font-semibold text-sm transition-all shadow-xs border border-transparent dark:border-slate-700"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {isAllCompleted ? 'Review Workout Log' : 'Start & Log Workout'}
                    <ChevronRight className="w-4 h-4" />
                  </Link>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Add Exercise Modal */}
      {isAddModalOpen && targetDay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-7 space-y-5 animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                  Day {targetDay.dayIndex}
                </span>
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white mt-1">
                  Add Exercise to {targetDay.dayLabel}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddExerciseSubmit} className="space-y-4">
              {/* Muscle Filter and Search */}
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                  Select Movement
                </label>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  {MUSCLE_FILTER_OPTIONS.map((m) => (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setModalMuscle(m.value)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                        modalMuscle === m.value
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <ExerciseCombobox
                  exercises={
                    modalMuscle === 'all'
                      ? catalog
                      : modalMuscle === 'cardio'
                      ? catalog.filter((c) => c.exercise_type === 'cardio')
                      : catalog.filter((c) => c.muscle_group === modalMuscle)
                  }
                  selectedExerciseId={modalExerciseId}
                  onSelect={(exercise) => setModalExerciseId(exercise.id)}
                  placeholder="Search movement or muscle group (e.g. Bench Press, Treadmill)..."
                />
              </div>

              {/* Target Parameters (Strength vs Cardio) */}
              {(() => {
                const chosen = catalog.find((c) => c.id === modalExerciseId)
                const isCardio = isCardioExercise(chosen)
                if (isCardio) {
                  return (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-orange-600 dark:text-orange-400 uppercase mb-1">
                          Duration (min)
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={modalDurationMinutes}
                          onChange={(e) => setModalDurationMinutes(e.target.value)}
                          placeholder="20"
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-orange-300 dark:border-orange-800 rounded-xl text-sm font-mono font-bold text-center text-slate-900 dark:text-white focus:border-orange-500 outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                          Distance (km)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.1"
                          value={modalDistanceKm}
                          onChange={(e) => setModalDistanceKm(e.target.value)}
                          placeholder="Optional"
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-center text-slate-900 dark:text-white placeholder-slate-400 focus:border-emerald-500 outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                          Intensity / Pace
                        </label>
                        <input
                          type="text"
                          value={modalIntensity}
                          onChange={(e) => setModalIntensity(e.target.value)}
                          placeholder="Zone 2"
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-center text-slate-900 dark:text-white placeholder-slate-400 focus:border-emerald-500 outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                          Rest (s)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="5"
                          inputMode="numeric"
                          value={modalRestSeconds}
                          onChange={(e) => setModalRestSeconds(e.target.value)}
                          placeholder="Optional"
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-center text-slate-900 dark:text-white placeholder-slate-400 focus:border-emerald-500 outline-none"
                        />
                      </div>
                    </div>
                  )
                }

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                        Sets
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="10"
                        value={modalSets}
                        onChange={(e) => setModalSets(parseInt(e.target.value) || 3)}
                        required
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-center text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                        Target Reps
                      </label>
                      <input
                        type="text"
                        value={modalReps}
                        onChange={(e) => setModalReps(e.target.value)}
                        placeholder="8-10"
                        required
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-center text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                        Weight (kg)
                      </label>
                      <input
                        type="number"
                        step="2.5"
                        value={modalWeight}
                        onChange={(e) => setModalWeight(parseFloat(e.target.value) || 0)}
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-center text-emerald-700 dark:text-emerald-400 focus:border-emerald-500 outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                        Rest (s)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="5"
                        inputMode="numeric"
                        value={modalRestSeconds}
                        onChange={(e) => setModalRestSeconds(e.target.value)}
                        placeholder="Optional"
                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-center text-slate-900 dark:text-white placeholder-slate-400 focus:border-emerald-500 outline-none"
                      />
                    </div>
                  </div>
                )
              })()}

              {/* Coaching Notes */}
              <div>
                <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase mb-1">
                  Coaching Notes / Cue (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. 2 sec pause at chest, explode up"
                  value={modalNotes}
                  onChange={(e) => setModalNotes(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:border-emerald-500 outline-none"
                />
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPlan || !modalExerciseId}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all disabled:opacity-50"
                >
                  <Check className="w-4 h-4 stroke-[3]" />
                  Add Exercise
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
