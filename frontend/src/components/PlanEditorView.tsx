import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  BookmarkPlus,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Dumbbell,
  FolderOpen,
  GripVertical,
  Layers,
  Link2,
  Plus,
  Trash2,
  Unlink,
  Users,
  Wand2,
  Zap,
} from 'lucide-react'
import { SupersetConnector } from './SupersetConnector'
import { PlanBuilderRow } from './PlanBuilderRow'
import {
  buildDayBlocks,
  linkBlockWithNext,
  moveMemberInSuperset,
  normalizeDayOrder,
  parseRestSecondsInput,
  ungroupSuperset,
  unlinkExercise,
  updateExerciseRestSeconds,
} from '../lib/supersets'
import {
  computeDayStats,
  fromSupersetAdapters,
  getMondayOfCurrentWeek,
  mapTemplateDays,
  moveBlockAcrossDays,
  moveSingleExerciseToDay,
  normalizeSplitType,
  serializeBuilderDraft,
  SPLIT_TEMPLATES,
  toSupersetAdapters,
  type BuilderDay,
  type BuilderExercise,
  type BuilderSupersetAdapter,
} from '../lib/planBuilder'
import { MOCK_EXERCISES } from '../lib/mockData'
import type {
  ClientLookupResponse,
  Exercise,
  ExerciseType,
  SavedPlanSummary,
  SplitType,
  WeeklyPlanWithExercises,
} from '../types'

const SPLIT_OPTIONS: { value: SplitType; label: string }[] = [
  { value: 'push_pull_legs', label: 'Push Pull Legs' },
  { value: 'upper_lower', label: 'Upper Lower' },
  { value: 'bro_split', label: 'Bro Split' },
  { value: 'full_body', label: 'Full Body' },
  { value: 'custom', label: 'Custom' },
]

export type PlanEditorKind =
  | 'create_personal'
  | 'edit_saved'
  | 'edit_active_saved'
  | 'edit_active_unsaved'
  | 'coach_edit_client'
  | 'coach_create_client'

export interface PlanEditorSubmitPayload {
  name: string
  description: string | null
  splitType: SplitType
  weekStart: string
  setActive: boolean
  saveCopyToLibrary: boolean
  days: BuilderDay[]
}

interface PlanEditorViewProps {
  kind: PlanEditorKind
  exercisesList: Exercise[]
  initialName: string
  initialDescription: string | null
  initialSplitType: SplitType
  initialWeekStart: string
  initialSetActive: boolean
  initialDays: BuilderDay[]
  existingActivePlan: WeeklyPlanWithExercises | null
  client?: ClientLookupResponse | null
  savedPlans?: SavedPlanSummary[]
  canCreateMoreSavedPlans?: boolean
  savedCount?: number
  savedLimit?: number
  backLabel: string
  saving: boolean
  rollingOver?: boolean
  errorBanner: string | null
  onBack: () => void
  onSubmit: (payload: PlanEditorSubmitPayload) => Promise<void>
  onRollover?: () => Promise<void>
  onLoadSavedTemplateForClient?: (planId: string) => Promise<{
    splitType: SplitType
    days: BuilderDay[]
    name: string
  } | null>
}

export function PlanEditorView({
  kind,
  exercisesList,
  initialName,
  initialDescription,
  initialSplitType,
  initialWeekStart,
  initialSetActive,
  initialDays,
  existingActivePlan,
  client,
  savedPlans = [],
  canCreateMoreSavedPlans = true,
  savedCount = 0,
  savedLimit = 5,
  backLabel,
  saving,
  rollingOver = false,
  errorBanner,
  onBack,
  onSubmit,
  onRollover,
  onLoadSavedTemplateForClient,
}: PlanEditorViewProps) {
  const isClientMode = kind === 'coach_edit_client' || kind === 'coach_create_client'
  const isEditingWeeklyLogs =
    kind === 'edit_active_saved' ||
    kind === 'edit_active_unsaved' ||
    kind === 'coach_edit_client'
  const canApplySplitTemplates = kind === 'create_personal' || kind === 'coach_create_client'
  const showNameFields =
    kind === 'create_personal' || kind === 'edit_saved' || kind === 'edit_active_saved'

  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(initialDescription || '')
  const [splitType, setSplitType] = useState<SplitType>(initialSplitType)
  const [weekStart, setWeekStart] = useState(initialWeekStart || getMondayOfCurrentWeek())
  const [setActive, setSetActive] = useState(initialSetActive)
  const [saveCopyToLibrary, setSaveCopyToLibrary] = useState(false)
  const [copyName, setCopyName] = useState(
    `${initialSplitType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}`
  )
  const [days, setDays] = useState<BuilderDay[]>(initialDays)
  const [localError, setLocalError] = useState<string | null>(null)
  const [loadingTemplateId, setLoadingTemplateId] = useState<string | null>(null)
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false)

  const [focusedDayIndex, setFocusedDayIndex] = useState<number | null>(null)
  const [collapsedDays, setCollapsedDays] = useState<Record<number, boolean>>({})
  const [draggedBlock, setDraggedBlock] = useState<{
    dayIndex: number
    blockIndex: number
    label: string
  } | null>(null)
  const [dragOverTarget, setDragOverTarget] = useState<{
    dayIndex: number
    blockIndex?: number
    isEndZone?: boolean
  } | null>(null)

  const initialSnapshot = useMemo(
    () =>
      JSON.stringify({
        name: initialName,
        description: initialDescription || '',
        setActive: initialSetActive,
        draft: serializeBuilderDraft(initialWeekStart, initialSplitType, initialDays),
      }),
    [initialName, initialDescription, initialSetActive, initialWeekStart, initialSplitType, initialDays]
  )

  const currentSnapshot = useMemo(
    () =>
      JSON.stringify({
        name,
        description,
        setActive,
        draft: serializeBuilderDraft(weekStart, splitType, days),
      }),
    [name, description, setActive, weekStart, splitType, days]
  )

  const isDirty = currentSnapshot !== initialSnapshot
  const visibleDays =
    focusedDayIndex === null ? days : days.filter((d) => d.dayIndex === focusedDayIndex)
  const totalExercisesCount = days.reduce((sum, d) => sum + d.exercises.length, 0)
  const allCollapsed = days.length > 0 && days.every((d) => Boolean(collapsedDays[d.dayIndex]))

  const handleApplyTemplate = (type: SplitType) => {
    setSplitType(type)
    if (!canApplySplitTemplates) return
    if (type === 'custom') {
      setDays([])
      setFocusedDayIndex(null)
      return
    }
    const template = SPLIT_TEMPLATES[type] || []
    setDays(mapTemplateDays(template, exercisesList))
    setFocusedDayIndex(null)
    setCollapsedDays({})
  }

  const handleLoadClientSavedTemplate = async (planId: string) => {
    if (!onLoadSavedTemplateForClient) return
    setLoadingTemplateId(planId)
    setLocalError(null)
    try {
      const loaded = await onLoadSavedTemplateForClient(planId)
      if (loaded) {
        setSplitType(normalizeSplitType(loaded.splitType))
        setDays(loaded.days)
        setFocusedDayIndex(null)
        setCollapsedDays({})
      }
    } catch (err: any) {
      setLocalError(err?.message || 'Failed to load saved template.')
    } finally {
      setLoadingTemplateId(null)
    }
  }

  // Day CRUD & Collapse Helpers
  const handleAddDay = () => {
    const nextIndex = days.reduce((max, d) => Math.max(max, d.dayIndex), 0) + 1
    setDays((prev) => [
      ...prev,
      { dayIndex: nextIndex, dayLabel: `Day ${nextIndex}`, exercises: [] },
    ])
    setCollapsedDays((prev) => ({ ...prev, [nextIndex]: false }))
    if (focusedDayIndex !== null) {
      setFocusedDayIndex(nextIndex)
    }
  }

  const handleRemoveDay = (dayIndexToRemove: number) => {
    const targetDay = days.find((d) => d.dayIndex === dayIndexToRemove)
    if (!targetDay) return
    const hasLogged = targetDay.exercises.some(
      (ex) => Boolean(ex.actualLog) || ex.status === 'completed'
    )
    if (
      hasLogged &&
      !confirm(
        `"${targetDay.dayLabel}" contains logged workout entries. Removing this day will permanently delete those logs when you save. Continue?`
      )
    ) {
      return
    }
    setDays((prev) =>
      prev
        .filter((d) => d.dayIndex !== dayIndexToRemove)
        .map((d, i) => ({ ...d, dayIndex: i + 1 }))
    )
    if (focusedDayIndex === dayIndexToRemove) {
      setFocusedDayIndex(null)
    }
  }

  const handleDayLabelChange = (dayIndex: number, newLabel: string) => {
    setDays((prev) =>
      prev.map((d) => (d.dayIndex === dayIndex ? { ...d, dayLabel: newLabel } : d))
    )
  }

  const toggleDayCollapse = (dayIndex: number) => {
    setCollapsedDays((prev) => ({ ...prev, [dayIndex]: !prev[dayIndex] }))
  }

  const handleToggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedDays({})
    } else {
      const next: Record<number, boolean> = {}
      days.forEach((d) => {
        next[d.dayIndex] = true
      })
      setCollapsedDays(next)
    }
  }

  // Exercise CRUD & Superset Helpers
  const handleAddExerciseToDay = (dayIndex: number) => {
    const defaultEx = exercisesList[0] || MOCK_EXERCISES[0]
    const isCardio = defaultEx.exercise_type === 'cardio'
    setCollapsedDays((prev) => ({ ...prev, [dayIndex]: false }))
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        return {
          ...d,
          exercises: [
            ...d.exercises,
            {
              tempId: `${dayIndex}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              exerciseId: defaultEx.id,
              exerciseName: defaultEx.name,
              exerciseType: defaultEx.exercise_type || 'strength',
              muscleGroup: defaultEx.muscle_group,
              targetSets: 3,
              targetReps: '8-10',
              targetWeightKg: 50,
              targetDurationMinutes: isCardio ? 20 : null,
              targetDistanceKm: null,
              targetIntensity: '',
              coachingNotes: '',
              supersetGroup: null,
              restSeconds: null,
              youtubeUrl: defaultEx.youtube_url ?? null,
            },
          ],
        }
      })
    )
  }

  const updateDayExercises = (
    dayIndex: number,
    transform: (adapters: BuilderSupersetAdapter[]) => BuilderSupersetAdapter[]
  ) => {
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        const nextAdapters = transform(toSupersetAdapters(d.exercises))
        return { ...d, exercises: fromSupersetAdapters(nextAdapters) }
      })
    )
  }

  const handleRemoveExercise = (dayIndex: number, tempId: string) => {
    const day = days.find((d) => d.dayIndex === dayIndex)
    const ex = day?.exercises.find((e) => e.tempId === tempId)
    if (
      ex &&
      (Boolean(ex.actualLog) || ex.status === 'completed') &&
      !confirm(
        `"${ex.exerciseName}" already has a logged workout entry. Removing it will permanently delete that log when you save. Continue?`
      )
    ) {
      return
    }
    updateDayExercises(dayIndex, (adapters) =>
      normalizeDayOrder(adapters.filter((a) => a.id !== tempId))
    )
  }

  const handleLinkBlockWithNext = (dayIndex: number, blockIndex: number) => {
    updateDayExercises(dayIndex, (adapters) => linkBlockWithNext(adapters, blockIndex))
  }

  const handleUnlinkExercise = (dayIndex: number, tempId: string) => {
    updateDayExercises(dayIndex, (adapters) => unlinkExercise(adapters, tempId))
  }

  const handleUngroupSuperset = (dayIndex: number, groupId: string) => {
    updateDayExercises(dayIndex, (adapters) => ungroupSuperset(adapters, groupId))
  }

  const handleMoveBlock = (
    sourceDayIndex: number,
    sourceBlockIndex: number,
    targetDayIndex: number,
    targetBlockPosition: number
  ) => {
    setDays((prev) =>
      moveBlockAcrossDays(
        prev,
        sourceDayIndex,
        sourceBlockIndex,
        targetDayIndex,
        targetBlockPosition
      )
    )
  }

  const handleMoveSingleToDay = (
    sourceDayIndex: number,
    tempId: string,
    targetDayIndex: number
  ) => {
    setDays((prev) => moveSingleExerciseToDay(prev, sourceDayIndex, tempId, targetDayIndex))
  }

  const handleMoveSupersetMember = (
    dayIndex: number,
    groupId: string,
    fromMemberIdx: number,
    toMemberIdx: number
  ) => {
    updateDayExercises(dayIndex, (adapters) =>
      moveMemberInSuperset(adapters, groupId, fromMemberIdx, toMemberIdx)
    )
  }

  const handleUpdateRestSeconds = (
    dayIndex: number,
    tempId: string,
    restSeconds: number | null
  ) => {
    updateDayExercises(dayIndex, (adapters) =>
      updateExerciseRestSeconds(adapters, tempId, restSeconds)
    )
  }

  const handleUpdateExercise = (
    dayIndex: number,
    tempId: string,
    field: keyof BuilderExercise,
    value: any
  ) => {
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        return {
          ...d,
          exercises: d.exercises.map((ex) =>
            ex.tempId === tempId ? { ...ex, [field]: value } : ex
          ),
        }
      })
    )
  }

  const handleSelectExercise = (dayIndex: number, tempId: string, exercise: Exercise) => {
    const nextType: ExerciseType = exercise.exercise_type || 'strength'
    setDays((prev) =>
      prev.map((d) => {
        if (d.dayIndex !== dayIndex) return d
        return {
          ...d,
          exercises: d.exercises.map((ex) => {
            if (ex.tempId !== tempId) return ex
            return {
              ...ex,
              exerciseId: exercise.id,
              exerciseName: exercise.name,
              exerciseType: nextType,
              muscleGroup: exercise.muscle_group,
              youtubeUrl: exercise.youtube_url ?? null,
              targetDurationMinutes:
                nextType === 'cardio' ? ex.targetDurationMinutes || 20 : ex.targetDurationMinutes,
            }
          }),
        }
      })
    )
  }

  // Drag & Drop Handlers
  const handleBlockDragStart = (
    e: React.DragEvent,
    dayIndex: number,
    blockIndex: number,
    label: string
  ) => {
    const targetTag = (e.target as HTMLElement | null)?.tagName
    if (targetTag && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(targetTag)) {
      e.preventDefault()
      return
    }
    e.dataTransfer.setData('text/plain', `${dayIndex}:${blockIndex}`)
    e.dataTransfer.effectAllowed = 'move'
    setDraggedBlock({ dayIndex, blockIndex, label })
  }

  const handleDragEnd = () => {
    setDraggedBlock(null)
    setDragOverTarget(null)
  }

  const handleBlockDragOver = (e: React.DragEvent, dayIndex: number, blockIndex: number) => {
    e.preventDefault()
    e.stopPropagation()
    if (!draggedBlock) return
    const rect = e.currentTarget.getBoundingClientRect()
    const isBottom = e.clientY > rect.top + rect.height / 2
    const targetPos = isBottom ? blockIndex + 1 : blockIndex
    if (
      dragOverTarget?.dayIndex !== dayIndex ||
      dragOverTarget?.blockIndex !== targetPos ||
      dragOverTarget?.isEndZone
    ) {
      setDragOverTarget({ dayIndex, blockIndex: targetPos, isEndZone: false })
    }
  }

  const handleBlockDrop = (e: React.DragEvent, dayIndex: number, blockIndex: number) => {
    e.preventDefault()
    e.stopPropagation()
    if (!draggedBlock) return
    const rect = e.currentTarget.getBoundingClientRect()
    const isBottom = e.clientY > rect.top + rect.height / 2
    let targetPos = isBottom ? blockIndex + 1 : blockIndex
    const { dayIndex: srcDay, blockIndex: srcBlock } = draggedBlock
    if (srcDay === dayIndex && targetPos > srcBlock) {
      targetPos -= 1
    }
    handleDragEnd()
    handleMoveBlock(srcDay, srcBlock, dayIndex, targetPos)
  }

  const handleDayContainerDragOver = (e: React.DragEvent, dayIndex: number) => {
    e.preventDefault()
    if (!draggedBlock) return
    if (dragOverTarget?.dayIndex !== dayIndex || !dragOverTarget?.isEndZone) {
      setDragOverTarget({ dayIndex, isEndZone: true })
    }
  }

  const handleDayContainerDrop = (
    e: React.DragEvent,
    dayIndex: number,
    fallbackBlockCount: number
  ) => {
    e.preventDefault()
    e.stopPropagation()
    if (!draggedBlock) return
    const { dayIndex: srcDay, blockIndex: srcBlock } = draggedBlock
    handleDragEnd()
    handleMoveBlock(srcDay, srcBlock, dayIndex, fallbackBlockCount)
  }

  // Submit & Active-Plan Replacement Guard
  const buildSubmitPayload = (): PlanEditorSubmitPayload => ({
    name: kind === 'edit_active_unsaved' ? copyName.trim() : name.trim(),
    description: description.trim() || null,
    splitType,
    weekStart,
    setActive,
    saveCopyToLibrary,
    days,
  })

  const needsReplaceConfirmation = () => {
    if (!existingActivePlan || existingActivePlan.status !== 'active') return false
    if (kind === 'coach_create_client') return true
    if ((kind === 'create_personal' || kind === 'edit_saved') && setActive) return true
    return false
  }

  const handlePrimaryClick = async () => {
    setLocalError(null)
    if (days.length === 0 || days.every((d) => d.exercises.length === 0)) {
      setLocalError('Please add at least one day and exercise before saving.')
      return
    }
    if (showNameFields && !name.trim()) {
      setLocalError('Please give this plan a name.')
      return
    }
    if (kind === 'edit_active_unsaved' && saveCopyToLibrary && !copyName.trim()) {
      setLocalError('Please enter a name to save this plan into your collection.')
      return
    }
    if (kind === 'create_personal' && !canCreateMoreSavedPlans && !setActive) {
      setLocalError(
        `Saved plan limit reached (${savedCount}/${savedLimit}). Delete an existing plan or enable "Set as Active Plan" instead.`
      )
      return
    }

    if (needsReplaceConfirmation()) {
      setShowReplaceConfirm(true)
      return
    }

    await onSubmit(buildSubmitPayload())
  }

  const editorTitle = () => {
    if (kind === 'coach_edit_client') {
      return `Edit Plan · ${client?.display_name || client?.email || 'Client'}`
    }
    if (kind === 'coach_create_client') {
      return `New Plan · ${client?.display_name || client?.email || 'Client'}`
    }
    if (kind === 'create_personal') return 'Create New Plan'
    if (kind === 'edit_active_saved') return `Edit Active Plan`
    if (kind === 'edit_active_unsaved') return 'Edit Active Plan (Not Saved)'
    return 'Edit Saved Plan'
  }

  const submitLabel = () => {
    if (saving) {
      return kind === 'coach_create_client' ? 'Assigning...' : 'Saving...'
    }
    if (kind === 'coach_create_client') return 'Assign Plan'
    if (kind === 'coach_edit_client') return 'Save Changes'
    if (kind === 'create_personal') return setActive ? 'Save & Activate' : 'Save Plan'
    if (kind === 'edit_saved') return setActive ? 'Save & Activate' : 'Save Changes'
    return 'Save Changes'
  }

  const displayedError = localError || errorBanner

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-24">
      {/* Slim Focused Editor Toolbar */}
      <div className="sticky top-[68px] z-30 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 shadow-sm px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <button
            type="button"
            onClick={() => {
              if (isDirty && !confirm('Discard unsaved edits and go back?')) return
              onBack()
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{backLabel}</span>
          </button>

          <span className="h-4 w-px bg-slate-200 dark:bg-slate-700 hidden sm:inline-block" />

          <h1 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
            {editorTitle()}
          </h1>

          {isDirty && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/80">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              Unsaved
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 self-end sm:self-auto">
          {isEditingWeeklyLogs && onRollover && (
            <button
              type="button"
              onClick={onRollover}
              disabled={rollingOver}
              title="Copy this plan to next week with fresh logs"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-xs transition-all"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden md:inline">{rollingOver ? 'Rolling...' : 'Roll Over'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handlePrimaryClick}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            {submitLabel()}
          </button>
        </div>
      </div>

      {displayedError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-semibold flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{displayedError}</span>
        </div>
      )}

      {/* Clean Plan Metadata Card */}
      <div className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5">
        {/* Coach Client Info Strip */}
        {isClientMode && client && (
          <div className="px-3.5 py-2.5 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span className="font-bold text-slate-900 dark:text-white">
                {client.display_name || 'Client'}
              </span>
              <span className="text-slate-500 dark:text-slate-400">{client.email}</span>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <span className="capitalize text-slate-600 dark:text-slate-300">
                {client.goal || 'General'} · {client.fitness_level || 'Intermediate'} ·{' '}
                {client.training_days_per_week || 4}d/wk
              </span>
            </div>
          </div>
        )}

        {/* Plan Name & Description (for Saved Plans & Create Personal) */}
        {showNameFields && (
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-6">
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                Plan Name *
              </label>
              <input
                type="text"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Hypertrophy PPL, Upper/Lower Strength"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-semibold focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
              />
            </div>

            <div className="md:col-span-6">
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                Notes / Description (Optional)
              </label>
              <input
                type="text"
                maxLength={500}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. 4-day hypertrophy focus with moderate volume"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
              />
            </div>
          </div>
        )}

        {/* Active Status Toggle + Effective Date + Split Selector */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
          {/* Active Toggle + Effective Date */}
          <div className="md:col-span-5 space-y-3">
            {(kind === 'create_personal' || kind === 'edit_saved') && (
              <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 cursor-pointer">
                <div className="flex items-center gap-2">
                  <Zap
                    className={`w-4 h-4 ${
                      setActive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                    }`}
                  />
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      Set as Active Plan
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Use this routine for your current training week
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={setActive}
                  onChange={(e) => setSetActive(e.target.checked)}
                  className="w-4 h-4 accent-emerald-600 rounded cursor-pointer"
                />
              </label>
            )}

            {(setActive || isEditingWeeklyLogs || isClientMode) && (
              <div>
                <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Effective Date (Week Starting)
                </label>
                <input
                  type="date"
                  value={weekStart}
                  onChange={(e) => setWeekStart(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
                />
              </div>
            )}

            {kind === 'edit_active_saved' && (
              <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium">
                Saving updates both your active week (keeping logged workouts intact) and your saved
                plan template.
              </p>
            )}

            {kind === 'edit_active_unsaved' && (
              <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 space-y-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!canCreateMoreSavedPlans}
                    checked={saveCopyToLibrary}
                    onChange={(e) => setSaveCopyToLibrary(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-emerald-600 rounded"
                  />
                  <div className="text-xs">
                    <span className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-1">
                      <BookmarkPlus className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      Also save into My Plans ({savedCount}/{savedLimit})
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {canCreateMoreSavedPlans
                        ? 'Saves a reusable copy and removes the "Not Saved" label.'
                        : 'Saved plan limit reached — delete an older plan to save this one.'}
                    </p>
                  </div>
                </label>
                {saveCopyToLibrary && (
                  <input
                    type="text"
                    maxLength={120}
                    value={copyName}
                    onChange={(e) => setCopyName(e.target.value)}
                    placeholder="Plan name for your collection..."
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:border-emerald-500"
                  />
                )}
              </div>
            )}
          </div>

          {/* Split Style / Starter Template Picker */}
          <div className="md:col-span-7 space-y-2">
            <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
              <Wand2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              {canApplySplitTemplates ? 'Starter Split Template' : 'Split Style Label'}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {SPLIT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleApplyTemplate(opt.value)}
                  className={`py-1.5 px-3 rounded-xl text-xs font-bold border transition-all ${
                    splitType === opt.value
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {!canApplySplitTemplates && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">
                Changing the split label keeps all your days, targets, and workout logs intact.
              </p>
            )}

            {/* Coach Quick-Load Saved Plan Picker when creating a new plan for a Client */}
            {kind === 'coach_create_client' && savedPlans.length > 0 && onLoadSavedTemplateForClient && (
              <div className="pt-3 mt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Or Load from Your Saved Plans
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {savedPlans.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      disabled={Boolean(loadingTemplateId)}
                      onClick={() => handleLoadClientSavedTemplate(sp.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-50 dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-300 border border-slate-200 dark:border-slate-700 transition-colors"
                    >
                      <Download className="w-3 h-3" />
                      <span>{loadingTemplateId === sp.id ? 'Loading...' : sp.name}</span>
                      <span className="font-mono text-[10px] text-slate-400">
                        ({sp.day_count}d)
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Day Filter & Focus Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          <button
            type="button"
            onClick={() => setFocusedDayIndex(null)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-all ${
              focusedDayIndex === null
                ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white shadow-xs'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            All Days ({days.length})
          </button>

          {days.map((d) => {
            const stats = computeDayStats(d)
            const isFocused = focusedDayIndex === d.dayIndex
            return (
              <button
                key={d.dayIndex}
                type="button"
                onClick={() => {
                  setFocusedDayIndex(isFocused ? null : d.dayIndex)
                  setCollapsedDays((prev) => ({ ...prev, [d.dayIndex]: false }))
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap border transition-all ${
                  isFocused
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700'
                }`}
              >
                <span
                  className={`font-mono text-[10px] font-extrabold ${
                    isFocused ? 'text-emerald-100' : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  #{d.dayIndex}
                </span>
                <span className="max-w-[120px] truncate">{d.dayLabel}</span>
                <span
                  className={`text-[10px] font-mono ${
                    isFocused ? 'text-emerald-100' : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  · {stats.exerciseCount}
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-2 flex-shrink-0 self-end sm:self-auto">
          {focusedDayIndex === null && days.length > 1 && (
            <button
              type="button"
              onClick={handleToggleCollapseAll}
              className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              {allCollapsed ? 'Expand All' : 'Collapse All'}
            </button>
          )}
          <button
            type="button"
            onClick={handleAddDay}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-800 shadow-2xs transition-all"
          >
            <Plus className="w-3.5 h-3.5" /> Add Day
          </button>
        </div>
      </div>

      {/* Days & Exercises Canvas */}
      <div className="space-y-4">
        {days.length === 0 ? (
          <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 space-y-3 shadow-xs">
            <Layers className="w-10 h-10 mx-auto text-emerald-600 dark:text-emerald-400 opacity-80" />
            <h3 className="font-bold text-base text-slate-900 dark:text-white">
              Custom Blank Routine
            </h3>
            <p className="text-xs max-w-md mx-auto text-slate-500 dark:text-slate-400">
              No training days added yet. Click &ldquo;Add First Day&rdquo; below to start defining
              workout days and movements.
            </p>
            <button
              type="button"
              onClick={handleAddDay}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-xs transition-all"
            >
              <Plus className="w-4 h-4" /> Add First Day
            </button>
          </div>
        ) : (
          visibleDays.map((day) => {
            const stats = computeDayStats(day)
            const isCollapsed = focusedDayIndex === null && Boolean(collapsedDays[day.dayIndex])
            const dayBlocks = buildDayBlocks(toSupersetAdapters(day.exercises))
            const isDropHighlighted =
              dragOverTarget?.dayIndex === day.dayIndex && dragOverTarget?.isEndZone

            return (
              <div
                key={day.dayIndex}
                onDragOver={(e) => handleDayContainerDragOver(e, day.dayIndex)}
                onDrop={(e) => {
                  if (isCollapsed) {
                    handleDayContainerDrop(e, day.dayIndex, dayBlocks.length)
                  }
                }}
                className={`rounded-2xl bg-white dark:bg-slate-900 border shadow-xs transition-all ${
                  isDropHighlighted
                    ? 'border-emerald-500 ring-2 ring-emerald-500/30'
                    : 'border-slate-200/90 dark:border-slate-800'
                }`}
              >
                {/* Day Card Header */}
                <div
                  className={`px-4 py-3.5 bg-slate-50/70 dark:bg-slate-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    isCollapsed
                      ? 'rounded-2xl'
                      : 'rounded-t-2xl border-b border-slate-200/80 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-2.5 flex-1 min-w-0">
                    {focusedDayIndex === null && (
                      <button
                        type="button"
                        onClick={() => toggleDayCollapse(day.dayIndex)}
                        title={isCollapsed ? 'Expand day' : 'Collapse day'}
                        className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors flex-shrink-0"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                    )}

                    <span className="px-2 py-0.5 rounded-lg bg-emerald-100/80 dark:bg-emerald-950/80 border border-emerald-200/80 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-mono font-extrabold text-xs flex-shrink-0">
                      D{day.dayIndex}
                    </span>

                    <input
                      type="text"
                      value={day.dayLabel}
                      onChange={(e) => handleDayLabelChange(day.dayIndex, e.target.value)}
                      placeholder={`Day ${day.dayIndex}`}
                      className="bg-transparent text-base font-extrabold text-slate-900 dark:text-white border-b border-transparent hover:border-slate-300 dark:hover:border-slate-600 focus:border-emerald-500 outline-none px-1 py-0.5 flex-1 min-w-[120px] max-w-md transition-all"
                    />
                  </div>

                  <div className="flex items-center gap-2 flex-wrap self-end sm:self-auto flex-shrink-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
                      <span>{stats.exerciseCount} mvts</span>
                      {stats.totalSets > 0 && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span>{stats.totalSets} sets</span>
                        </>
                      )}
                      {stats.supersetCount > 0 && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-indigo-600 dark:text-indigo-400">
                            {stats.supersetCount} SS
                          </span>
                        </>
                      )}
                      {isEditingWeeklyLogs && stats.exerciseCount > 0 && (
                        <span
                          className={`ml-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            stats.loggedCount === stats.exerciseCount
                              ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {stats.loggedCount}/{stats.exerciseCount} logged
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddExerciseToDay(day.dayIndex)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-300 border border-slate-200 dark:border-slate-700 transition-all"
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      Add
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemoveDay(day.dayIndex)}
                      title="Delete Day"
                      className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {isCollapsed && draggedBlock && isDropHighlighted && (
                  <div className="px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/40 rounded-b-2xl flex items-center justify-center gap-1.5 border-t border-emerald-200/70 dark:border-emerald-800/70">
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    Drop {draggedBlock.label} into {day.dayLabel}
                  </div>
                )}

                {!isCollapsed && (
                  <div>
                    {day.exercises.length === 0 ? (
                      <div
                        onDragOver={(e) => handleDayContainerDragOver(e, day.dayIndex)}
                        onDrop={(e) => handleDayContainerDrop(e, day.dayIndex, 0)}
                        className={`m-3 p-8 text-center rounded-xl border-2 border-dashed transition-all space-y-2 ${
                          isDropHighlighted
                            ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                            : 'bg-slate-50/50 dark:bg-slate-800/20 border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        <p className="text-xs font-medium">
                          {draggedBlock
                            ? `Drop ${draggedBlock.label} here into ${day.dayLabel}`
                            : 'No movements scheduled for this day yet. Click "+ Add" above or drop a movement here.'}
                        </p>
                      </div>
                    ) : (
                      <>
                        <div className="hidden lg:grid lg:grid-cols-[minmax(0,1fr)_272px_76px_156px] gap-3 px-4 py-2 bg-slate-50/40 dark:bg-slate-900/60 border-b border-slate-100 dark:border-slate-800/80 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 select-none">
                          <span className="pl-7">Movement</span>
                          <span>Targets (Sets × Reps · Load / Cardio)</span>
                          <span className="text-center">Rest</span>
                          <span className="text-right">Actions</span>
                        </div>

                        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {dayBlocks.map((block, bIdx) => {
                            const isDragged =
                              draggedBlock?.dayIndex === day.dayIndex &&
                              draggedBlock?.blockIndex === bIdx
                            const isOverBefore =
                              dragOverTarget?.dayIndex === day.dayIndex &&
                              dragOverTarget?.blockIndex === bIdx &&
                              !dragOverTarget?.isEndZone

                            if (block.type === 'single') {
                              const ex = block.exercise.raw
                              return (
                                <div key={ex.tempId} className="relative">
                                  {isOverBefore && (
                                    <div className="h-0.5 bg-emerald-500 shadow-sm shadow-emerald-500/50" />
                                  )}
                                  <div
                                    draggable={true}
                                    onDragStart={(e) =>
                                      handleBlockDragStart(
                                        e,
                                        day.dayIndex,
                                        bIdx,
                                        `"${ex.exerciseName}"`
                                      )
                                    }
                                    onDragEnd={handleDragEnd}
                                    onDragOver={(e) => handleBlockDragOver(e, day.dayIndex, bIdx)}
                                    onDrop={(e) => handleBlockDrop(e, day.dayIndex, bIdx)}
                                    className={isDragged ? 'opacity-30 transition-opacity' : ''}
                                  >
                                    <PlanBuilderRow
                                      exercise={ex}
                                      slotLabel={`${block.slotNumber}.`}
                                      dayIndex={day.dayIndex}
                                      allDays={days}
                                      exercisesList={exercisesList}
                                      isEditMode={isEditingWeeklyLogs}
                                      isInSuperset={false}
                                      blockIndex={bIdx}
                                      totalBlocks={dayBlocks.length}
                                      onSelectExercise={handleSelectExercise}
                                      onUpdateField={handleUpdateExercise}
                                      onUpdateRest={handleUpdateRestSeconds}
                                      onLinkWithNext={handleLinkBlockWithNext}
                                      onUnlinkFromSuperset={handleUnlinkExercise}
                                      onMoveBlock={handleMoveBlock}
                                      onMoveSupersetMember={handleMoveSupersetMember}
                                      onMoveToDay={handleMoveSingleToDay}
                                      onRemove={handleRemoveExercise}
                                    />
                                  </div>
                                </div>
                              )
                            }

                            const firstLabel = block.exercises[0]?.subLabel
                            const lastLabel =
                              block.exercises[block.exercises.length - 1]?.subLabel
                            const lastMember =
                              block.exercises[block.exercises.length - 1]?.exercise.raw

                            return (
                              <div key={block.groupId} className="relative p-2.5 sm:p-3">
                                {isOverBefore && (
                                  <div className="h-0.5 bg-indigo-500 rounded-full mb-2 shadow-sm shadow-indigo-500/50" />
                                )}
                                <div
                                  draggable={true}
                                  onDragStart={(e) =>
                                    handleBlockDragStart(
                                      e,
                                      day.dayIndex,
                                      bIdx,
                                      `Superset ${firstLabel}–${lastLabel}`
                                    )
                                  }
                                  onDragEnd={handleDragEnd}
                                  onDragOver={(e) => handleBlockDragOver(e, day.dayIndex, bIdx)}
                                  onDrop={(e) => handleBlockDrop(e, day.dayIndex, bIdx)}
                                  className={`rounded-2xl border border-l-4 border-indigo-200/90 dark:border-indigo-800/80 border-l-indigo-500 dark:border-l-indigo-400 bg-indigo-50/35 dark:bg-indigo-950/20 p-2.5 sm:p-3 space-y-1.5 transition-all ${
                                    isDragged ? 'opacity-30' : ''
                                  }`}
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                                    <div className="flex items-center gap-1.5">
                                      <span
                                        className="cursor-grab active:cursor-grabbing p-0.5 text-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 rounded"
                                        title="Drag entire superset within day or onto another day"
                                      >
                                        <GripVertical className="w-4 h-4" />
                                      </span>
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700">
                                        <Link2 className="w-2.5 h-2.5" />
                                        Superset {firstLabel}–{lastLabel}
                                      </span>
                                    </div>

                                    <div
                                      className="flex items-center gap-1"
                                      onMouseDown={(e) => e.stopPropagation()}
                                    >
                                      {bIdx < dayBlocks.length - 1 && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleLinkBlockWithNext(day.dayIndex, bIdx)
                                          }
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-700 transition-colors"
                                        >
                                          <Plus className="w-3 h-3" /> Add Next
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        disabled={bIdx === 0}
                                        onClick={() =>
                                          handleMoveBlock(day.dayIndex, bIdx, day.dayIndex, bIdx - 1)
                                        }
                                        title="Move superset up"
                                        className="p-1 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                      >
                                        <ChevronUp className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={bIdx === dayBlocks.length - 1}
                                        onClick={() =>
                                          handleMoveBlock(day.dayIndex, bIdx, day.dayIndex, bIdx + 1)
                                        }
                                        title="Move superset down"
                                        className="p-1 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                                      >
                                        <ChevronDown className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleUngroupSuperset(day.dayIndex, block.groupId)
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-amber-700 dark:hover:text-amber-300 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/40 border border-slate-200 dark:border-slate-700 transition-colors"
                                      >
                                        <Unlink className="w-3 h-3" /> Ungroup
                                      </button>
                                    </div>
                                  </div>

                                  <div>
                                    {block.exercises.map((member, mIdx) => (
                                      <div key={member.exercise.id}>
                                        <PlanBuilderRow
                                          exercise={member.exercise.raw}
                                          slotLabel={member.subLabel}
                                          dayIndex={day.dayIndex}
                                          allDays={days}
                                          exercisesList={exercisesList}
                                          isEditMode={isEditingWeeklyLogs}
                                          isInSuperset={true}
                                          blockIndex={bIdx}
                                          totalBlocks={dayBlocks.length}
                                          groupId={block.groupId}
                                          memberIndex={mIdx}
                                          totalMembers={block.exercises.length}
                                          onSelectExercise={handleSelectExercise}
                                          onUpdateField={handleUpdateExercise}
                                          onUpdateRest={handleUpdateRestSeconds}
                                          onLinkWithNext={handleLinkBlockWithNext}
                                          onUnlinkFromSuperset={handleUnlinkExercise}
                                          onMoveBlock={handleMoveBlock}
                                          onMoveSupersetMember={handleMoveSupersetMember}
                                          onMoveToDay={handleMoveSingleToDay}
                                          onRemove={handleRemoveExercise}
                                        />
                                        {mIdx < block.exercises.length - 1 && (
                                          <SupersetConnector
                                            editable
                                            restSeconds={member.exercise.rest_seconds}
                                            onChangeRest={(secs) =>
                                              handleUpdateRestSeconds(
                                                day.dayIndex,
                                                member.exercise.id,
                                                secs
                                              )
                                            }
                                          />
                                        )}
                                      </div>
                                    ))}
                                  </div>

                                  {lastMember && (
                                    <div
                                      className="pt-1 flex items-center justify-end gap-1.5 text-[11px]"
                                      onMouseDown={(e) => e.stopPropagation()}
                                    >
                                      <Clock className="w-3 h-3 text-indigo-500 dark:text-indigo-400" />
                                      <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                                        Rest between rounds:
                                      </span>
                                      <input
                                        type="number"
                                        min="0"
                                        step="5"
                                        inputMode="numeric"
                                        value={lastMember.restSeconds ?? ''}
                                        onChange={(e) =>
                                          handleUpdateRestSeconds(
                                            day.dayIndex,
                                            lastMember.tempId,
                                            parseRestSecondsInput(e.target.value)
                                          )
                                        }
                                        placeholder="opt"
                                        className="w-14 px-1.5 py-0.5 rounded-lg bg-white dark:bg-slate-800 border border-indigo-200 dark:border-slate-700 text-center font-mono text-[11px] font-bold text-slate-900 dark:text-white placeholder-slate-400 focus:border-indigo-500 outline-none"
                                      />
                                      <span className="text-slate-500 dark:text-slate-400">s</span>
                                    </div>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>

                        {draggedBlock && (
                          <div
                            onDragOver={(e) => {
                              e.preventDefault()
                              e.stopPropagation()
                              setDragOverTarget({
                                dayIndex: day.dayIndex,
                                blockIndex: dayBlocks.length,
                                isEndZone: true,
                              })
                            }}
                            onDrop={(e) => handleDayContainerDrop(e, day.dayIndex, dayBlocks.length)}
                            className={`m-3 py-2 px-4 rounded-xl border-2 border-dashed text-center transition-all ${
                              isDropHighlighted
                                ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-400 bg-slate-50/40 dark:bg-slate-800/20'
                            }`}
                          >
                            <p className="text-xs font-semibold flex items-center justify-center gap-1.5">
                              <ArrowUpDown className="w-3.5 h-3.5" />
                              Drop to move {draggedBlock.label} to end of {day.dayLabel}
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Footer Summary & Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-slate-200/80 dark:border-slate-800">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Dumbbell className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>
            {days.length} training day{days.length === 1 ? '' : 's'} · {totalExercisesCount}{' '}
            movement{totalExercisesCount === 1 ? '' : 's'} ·{' '}
            <span className="capitalize">{splitType.replace(/_/g, ' ')}</span>
          </span>
        </div>

        <div className="flex items-center gap-3 self-end sm:self-auto">
          <button
            type="button"
            onClick={() => {
              if (isDirty && !confirm('Discard unsaved edits and go back?')) return
              onBack()
            }}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handlePrimaryClick}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            {submitLabel()}
          </button>
        </div>
      </div>

      {/* Confirmation Modal when activating over an existing active plan */}
      {showReplaceConfirm && existingActivePlan && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !saving && setShowReplaceConfirm(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-8 space-y-5"
          >
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0 border border-amber-200 dark:border-amber-800">
                <AlertTriangle className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                  Replace Active Workout Plan?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isClientMode
                    ? `${client?.display_name || client?.email || 'This client'} already has an active plan.`
                    : 'You already have an active weekly plan running.'}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs sm:text-sm text-slate-700 dark:text-slate-300 space-y-2">
              <div className="pl-3 border-l-2 border-amber-500 font-mono text-xs text-amber-900 dark:text-amber-200">
                <p className="font-bold uppercase tracking-wider">
                  {existingActivePlan.split_type.replace(/_/g, ' ')}
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  Effective: {existingActivePlan.week_start}
                </p>
              </div>
              <p className="text-slate-600 dark:text-slate-400">
                Activating this plan for <strong>{weekStart}</strong> will replace the current
                active workout schedule (and any logged sets if overwriting the same week). Saved
                plans in your collection remain untouched.
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowReplaceConfirm(false)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs sm:text-sm transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  setShowReplaceConfirm(false)
                  await onSubmit(buildSubmitPayload())
                }}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold text-xs sm:text-sm shadow-md shadow-amber-600/20 transition-all flex items-center justify-center gap-2"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                {saving ? 'Activating...' : 'Yes, Replace Active Plan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
