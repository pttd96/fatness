import React, { useState, useEffect, useCallback, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Dumbbell,
  Edit3,
  ExternalLink,
  Flame,
  GripVertical,
  Layers,
  Link2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Unlink,
  Users,
  Wand2,
} from 'lucide-react'
import { api } from '../lib/api'
import { ExerciseCombobox } from '../components/ExerciseCombobox'
import { SupersetConnector } from '../components/SupersetConnector'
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
  builderDaysToCreatePayload,
  builderDaysToUpdatePayload,
  fromSupersetAdapters,
  getMondayOfCurrentWeek,
  mapTemplateDays,
  moveBlockAcrossDays,
  moveSingleExerciseToDay,
  normalizeSplitType,
  planToBuilderDays,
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
  SplitType,
  WeeklyPlanWithExercises,
} from '../types'
import {
  parseNonNegativeDecimalInput,
  parsePositiveIntInput,
} from '../lib/cardioLogParser'
import {
  estimateCardioCaloriesFromLog,
  formatCalorieTooltip,
} from '../lib/calorieCalculator'
import { useAuth } from '../hooks/useAuth'

const SPLIT_OPTIONS: { value: SplitType; label: string }[] = [
  { value: 'push_pull_legs', label: 'PUSH PULL LEGS' },
  { value: 'upper_lower', label: 'UPPER LOWER' },
  { value: 'bro_split', label: 'BRO SPLIT' },
  { value: 'full_body', label: 'FULL BODY' },
  { value: 'custom', label: 'CUSTOM' },
]

export function PlanBuilder() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { isCoach, userProfile } = useAuth()

  // URL query parameters
  const urlMode = searchParams.get('mode') // 'edit' | 'new' | null
  const urlClientId = isCoach ? searchParams.get('clientId') : null
  const urlRolledOver = searchParams.get('rolledOver') === '1'

  // Core Builder State
  const [builderMode, setBuilderMode] = useState<'edit' | 'create'>(
    urlMode === 'new' ? 'create' : 'edit'
  )
  const [editingPlan, setEditingPlan] = useState<WeeklyPlanWithExercises | null>(null)
  const [personalPlan, setPersonalPlan] = useState<WeeklyPlanWithExercises | null>(null)

  const [splitType, setSplitType] = useState<SplitType>('push_pull_legs')
  const [weekStart, setWeekStart] = useState<string>(() => getMondayOfCurrentWeek())
  const [days, setDays] = useState<BuilderDay[]>(SPLIT_TEMPLATES.push_pull_legs)
  const [exercisesList, setExercisesList] = useState<Exercise[]>(MOCK_EXERCISES)
  const catalogRef = useRef<Exercise[]>(MOCK_EXERCISES)

  // Loading & Action States
  const [loadingContext, setLoadingContext] = useState(true)
  const [saving, setSaving] = useState(false)
  const [rollingOver, setRollingOver] = useState(false)
  const [bannerNotice, setBannerNotice] = useState<string | null>(null)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)

  // Coach Recipient State
  const [assignTarget, setAssignTarget] = useState<'myself' | 'client'>(
    urlClientId ? 'client' : 'myself'
  )
  const [coachClients, setCoachClients] = useState<ClientLookupResponse[]>([])
  const [selectedClient, setSelectedClient] = useState<ClientLookupResponse | null>(null)
  const [clientSearchEmail, setClientSearchEmail] = useState('')
  const [searchingClient, setSearchingClient] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [showConfirmModal, setShowConfirmModal] = useState(false)

  // Drag & Drop State (block-level so supersets never split)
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

  const showNotice = useCallback((msg: string) => {
    setBannerNotice(msg)
    setTimeout(() => {
      setBannerNotice((prev) => (prev === msg ? null : prev))
    }, 4500)
  }, [])

  const hydrateFromExistingPlan = useCallback((plan: WeeklyPlanWithExercises) => {
    setBuilderMode('edit')
    setEditingPlan(plan)
    setWeekStart(plan.week_start)
    setSplitType(normalizeSplitType(plan.split_type))
    const hydratedDays = planToBuilderDays(plan)
    setDays(
      hydratedDays.length > 0
        ? hydratedDays
        : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }]
    )
    setErrorBanner(null)
  }, [])

  const hydrateForNewPlan = useCallback((catalog: Exercise[], preferredSplit?: string | null) => {
    const chosenSplit = normalizeSplitType(preferredSplit || 'push_pull_legs')
    setBuilderMode('create')
    setEditingPlan(null)
    setWeekStart(getMondayOfCurrentWeek())
    setSplitType(chosenSplit)
    if (chosenSplit === 'custom') {
      setDays([])
    } else {
      setDays(mapTemplateDays(SPLIT_TEMPLATES[chosenSplit] || [], catalog))
    }
    setErrorBanner(null)
  }, [])

  // Initial data load (catalog + personal/client context based on URL params)
  useEffect(() => {
    let cancelled = false

    async function init() {
      setLoadingContext(true)
      setErrorBanner(null)

      // 1. Load exercise catalog
      let catalog: Exercise[] = MOCK_EXERCISES
      try {
        const fetched = await api.exercises.list()
        if (fetched && fetched.length > 0) {
          catalog = fetched
        }
      } catch {
        // Fallback to MOCK_EXERCISES
      }
      if (cancelled) return
      catalogRef.current = catalog
      setExercisesList(catalog)

      // 2. Load coach roster in background if coach
      if (isCoach) {
        api.coach
          .listClients()
          .then((clients) => {
            if (!cancelled) setCoachClients(clients || [])
          })
          .catch((err) => {
            console.error('Failed to load coach clients:', err)
          })
      }

      // 3. Always fetch user's own current plan so toggling "For Myself" is instant
      let ownPlan: WeeklyPlanWithExercises | null = null
      try {
        ownPlan = await api.plans.getCurrent()
      } catch {
        ownPlan = null
      }
      if (cancelled) return
      setPersonalPlan(ownPlan)

      // 4. Hydrate based on URL params (Client vs Personal, Edit vs Create)
      if (isCoach && urlClientId) {
        setAssignTarget('client')
        try {
          const client = await api.coach.getClient(urlClientId)
          if (cancelled) return
          setSelectedClient(client)
          setClientSearchEmail(client.email || '')

          if (urlMode !== 'new' && client.active_plan) {
            hydrateFromExistingPlan(client.active_plan)
            if (urlRolledOver) {
              showNotice(
                `Plan rolled over to week of ${client.active_plan.week_start}! Adjust targets below and save.`
              )
            }
          } else {
            hydrateForNewPlan(catalog, client.split_type)
          }
        } catch (err: any) {
          if (!cancelled) {
            setSearchError(err.message || 'Failed to load client details.')
            hydrateForNewPlan(catalog)
          }
        }
      } else {
        setAssignTarget('myself')
        setSelectedClient(null)
        if (urlMode !== 'new' && ownPlan) {
          hydrateFromExistingPlan(ownPlan)
        } else {
          hydrateForNewPlan(catalog)
        }
      }

      if (!cancelled) {
        setLoadingContext(false)
      }
    }

    init()
    return () => {
      cancelled = true
    }
  }, [isCoach, urlClientId, urlMode, urlRolledOver, hydrateFromExistingPlan, hydrateForNewPlan, showNotice])

  // Recipient helpers
  const activeRecipientPlan: WeeklyPlanWithExercises | null =
    isCoach && assignTarget === 'client' ? selectedClient?.active_plan ?? null : personalPlan

  const handleSwitchTarget = (nextTarget: 'myself' | 'client') => {
    if (nextTarget === assignTarget) return
    setAssignTarget(nextTarget)
    setSearchError(null)
    setErrorBanner(null)

    if (nextTarget === 'myself') {
      setSelectedClient(null)
      setClientSearchEmail('')
      setSearchParams(personalPlan ? { mode: 'edit' } : { mode: 'new' }, { replace: true })
      if (personalPlan) {
        hydrateFromExistingPlan(personalPlan)
      } else {
        hydrateForNewPlan(catalogRef.current)
      }
    } else {
      // Switching to client without a selected client yet -> start in create mode until client picked
      setSearchParams({ mode: 'new' }, { replace: true })
      hydrateForNewPlan(catalogRef.current)
    }
  }

  const activateClient = async (client: ClientLookupResponse) => {
    setSearchError(null)
    setSelectedClient(client)
    setClientSearchEmail(client.email || '')

    if (client.active_plan) {
      setSearchParams({ clientId: client.client_id, mode: 'edit' }, { replace: true })
      hydrateFromExistingPlan(client.active_plan)
    } else {
      setSearchParams({ clientId: client.client_id, mode: 'new' }, { replace: true })
      hydrateForNewPlan(catalogRef.current, client.split_type)
    }
  }

  const handleSelectClientFromDropdown = async (clientId: string) => {
    setSearchError(null)
    if (!clientId) {
      setSelectedClient(null)
      setClientSearchEmail('')
      hydrateForNewPlan(catalogRef.current)
      return
    }

    try {
      setLoadingContext(true)
      const fresh = await api.coach.getClient(clientId)
      await activateClient(fresh)
    } catch {
      const cached = coachClients.find((c) => c.client_id === clientId)
      if (cached) {
        await activateClient(cached)
      }
    } finally {
      setLoadingContext(false)
    }
  }

  const handleLookupClient = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    const email = clientSearchEmail.trim()
    if (!email) return
    setSearchingClient(true)
    setSearchError(null)
    try {
      const data = await api.coach.lookupClient(email)
      await activateClient(data)
    } catch (err: any) {
      setSearchError(err.message || 'Client not found')
      setSelectedClient(null)
    } finally {
      setSearchingClient(false)
    }
  }

  const handleSwitchBuilderMode = (nextMode: 'edit' | 'create') => {
    if (nextMode === builderMode) return
    if (nextMode === 'edit') {
      if (!activeRecipientPlan) return
      const params: Record<string, string> = { mode: 'edit' }
      if (isCoach && assignTarget === 'client' && selectedClient) {
        params.clientId = selectedClient.client_id
      }
      setSearchParams(params, { replace: true })
      hydrateFromExistingPlan(activeRecipientPlan)
    } else {
      const params: Record<string, string> = { mode: 'new' }
      if (isCoach && assignTarget === 'client' && selectedClient) {
        params.clientId = selectedClient.client_id
      }
      setSearchParams(params, { replace: true })
      hydrateForNewPlan(
        catalogRef.current,
        assignTarget === 'client' ? selectedClient?.split_type : null
      )
    }
  }

  // Template application (Create Mode)
  const handleApplyTemplate = (type: SplitType) => {
    setSplitType(type)
    if (builderMode === 'edit') {
      // In edit mode, split type selector only changes the plan's split_type metadata without wiping days
      return
    }
    if (type === 'custom') {
      setDays([])
      return
    }
    const template = SPLIT_TEMPLATES[type] || []
    setDays(mapTemplateDays(template, exercisesList))
  }

  // Day CRUD
  const handleAddDay = () => {
    const nextIndex = days.reduce((max, d) => Math.max(max, d.dayIndex), 0) + 1
    setDays((prev) => [
      ...prev,
      {
        dayIndex: nextIndex,
        dayLabel: `Day ${nextIndex}`,
        exercises: [],
      },
    ])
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
  }

  const handleDayLabelChange = (dayIndex: number, newLabel: string) => {
    setDays((prev) =>
      prev.map((d) => (d.dayIndex === dayIndex ? { ...d, dayLabel: newLabel } : d))
    )
  }

  // Exercise CRUD & Superset Handlers
  const handleAddExerciseToDay = (dayIndex: number) => {
    const defaultEx = exercisesList[0] || MOCK_EXERCISES[0]
    const isCardio = defaultEx.exercise_type === 'cardio'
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
        return {
          ...d,
          exercises: fromSupersetAdapters(nextAdapters),
        }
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
          exercises: d.exercises.map((ex) => {
            if (ex.tempId !== tempId) return ex
            return { ...ex, [field]: value }
          }),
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

  // HTML5 Drag & Drop Handlers (block-level, supports cross-day & within-day)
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

  // Roll Over to Next Week
  const handleRolloverPlan = async () => {
    if (!editingPlan) return
    setRollingOver(true)
    setErrorBanner(null)
    try {
      if (isCoach && assignTarget === 'client' && selectedClient) {
        const rolled = await api.coach.rolloverPlan(selectedClient.client_id)
        const updatedClient = { ...selectedClient, active_plan: rolled }
        setSelectedClient(updatedClient)
        setCoachClients((prev) =>
          prev.map((c) => (c.client_id === selectedClient.client_id ? updatedClient : c))
        )
        hydrateFromExistingPlan(rolled)
        showNotice(
          `Plan rolled over to week of ${rolled.week_start}! Adjust targets below and save.`
        )
      } else {
        const rolled = await api.plans.rollover()
        setPersonalPlan(rolled)
        hydrateFromExistingPlan(rolled)
        showNotice(
          `Plan rolled over to week of ${rolled.week_start}! Adjust targets below and save.`
        )
      }
    } catch (err: any) {
      setErrorBanner(err.message || 'Failed to roll over plan')
    } finally {
      setRollingOver(false)
    }
  }

  // Save Flows (Update In-Place vs Create New)
  const executeUpdateExistingPlan = async () => {
    if (!editingPlan) return
    setSaving(true)
    setErrorBanner(null)
    try {
      const formattedExercises = builderDaysToUpdatePayload(days)

      if (isCoach && assignTarget === 'client' && selectedClient) {
        await api.coach.updatePlan(selectedClient.client_id, editingPlan.id, {
          week_start: weekStart,
          split_type: splitType,
          exercises: formattedExercises,
        })
        const nextUrl = selectedClient.email
          ? `/coach?email=${encodeURIComponent(selectedClient.email)}`
          : '/coach'
        navigate(nextUrl)
      } else {
        await api.plans.update(editingPlan.id, {
          week_start: weekStart,
          split_type: splitType,
          exercises: formattedExercises,
        })
        navigate('/dashboard')
      }
    } catch (err: any) {
      setErrorBanner(`Error saving changes: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const executeCreatePlan = async () => {
    setSaving(true)
    setErrorBanner(null)
    try {
      const formattedExercises = builderDaysToCreatePayload(days)

      if (isCoach && assignTarget === 'client' && selectedClient) {
        await api.coach.createOrUpdatePlan(selectedClient.client_id, {
          week_start: weekStart,
          split_type: splitType,
          exercises: formattedExercises,
        })
        const nextUrl = selectedClient.email
          ? `/coach?email=${encodeURIComponent(selectedClient.email)}`
          : '/coach'
        navigate(nextUrl)
      } else {
        await api.plans.create({
          week_start: weekStart,
          split_type: splitType,
          exercises: formattedExercises,
        })
        navigate('/dashboard')
      }
    } catch (err: any) {
      setErrorBanner(`Error creating plan: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  const handlePrimarySubmit = async () => {
    if (days.length === 0 || days.every((d) => d.exercises.length === 0)) {
      setErrorBanner('Please add at least one day and exercise before saving your plan.')
      return
    }

    if (isCoach && assignTarget === 'client' && !selectedClient) {
      setErrorBanner('Please select or look up a client before saving.')
      return
    }

    if (builderMode === 'edit' && editingPlan) {
      await executeUpdateExistingPlan()
      return
    }

    // Creating a new plan: warn if recipient already has an active plan
    if (activeRecipientPlan && activeRecipientPlan.status === 'active') {
      setShowConfirmModal(true)
      return
    }

    await executeCreatePlan()
  }

  const cancelDestination =
    isCoach && assignTarget === 'client'
      ? selectedClient?.email
        ? `/coach?email=${encodeURIComponent(selectedClient.email)}`
        : '/coach'
      : '/dashboard'

  const primaryButtonLabel = () => {
    if (saving) {
      if (builderMode === 'edit') return 'Saving Changes...'
      return isCoach && assignTarget === 'client' ? 'Assigning Plan...' : 'Creating Plan...'
    }
    if (builderMode === 'edit') {
      return isCoach && assignTarget === 'client'
        ? `Save Changes for ${selectedClient?.display_name || selectedClient?.email || 'Client'}`
        : 'Save Plan Changes'
    }
    return isCoach && assignTarget === 'client'
      ? `Assign to ${selectedClient?.display_name || selectedClient?.email || 'Client'}`
      : 'Save & Activate Plan'
  }

  if (loadingContext) {
    return (
      <div className="max-w-5xl mx-auto py-24 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mr-3" />
        Loading Plan Builder...
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto space-y-7 pb-24">
      {/* Back Breadcrumb when managing a client */}
      {isCoach && assignTarget === 'client' && (
        <div>
          <Link
            to={cancelDestination}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Clients
          </Link>
        </div>
      )}

      {/* Page Title & Primary Save CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-3">
            <Layers className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
            Workout Plan Builder
          </h1>
          <p className="text-slate-600 dark:text-slate-400 text-sm mt-1">
            {builderMode === 'edit' && editingPlan
              ? 'Edit movements, targets, supersets, and day order. Existing workout logs stay safely preserved.'
              : 'Create a brand-new weekly workout routine from scratch or customize a proven split template.'}
          </p>
        </div>

        <button
          type="button"
          onClick={handlePrimarySubmit}
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all self-start sm:self-auto"
        >
          <Check className="w-4 h-4 stroke-[3]" />
          {primaryButtonLabel()}
        </button>
      </div>

      {/* Notices & Errors */}
      {bannerNotice && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-semibold flex items-center gap-2.5 shadow-xs animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
          <span>{bannerNotice}</span>
        </div>
      )}

      {errorBanner && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-semibold flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* Coach Recipient Panel */}
      {isCoach && (
        <div className="p-6 sm:p-7 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                Plan Recipient
              </h2>
              <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">
                Build or edit your own personal plan, or manage a client&apos;s training routine.
              </p>
            </div>

            <div className="inline-flex p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => handleSwitchTarget('myself')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  assignTarget === 'myself'
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                For Myself
              </button>
              <button
                type="button"
                onClick={() => handleSwitchTarget('client')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  assignTarget === 'client'
                    ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                For a Client
              </button>
            </div>
          </div>

          {assignTarget === 'client' && (
            <div className="pt-2 space-y-4 border-t border-slate-100 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2">
                    My Assigned Clients {coachClients.length > 0 && `(${coachClients.length})`}
                  </label>
                  <select
                    value={selectedClient?.client_id || ''}
                    onChange={(e) => handleSelectClientFromDropdown(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-semibold focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
                  >
                    <option value="">-- Select from your client roster --</option>
                    {coachClients.map((c) => (
                      <option key={c.client_id} value={c.client_id}>
                        {c.display_name ? `${c.display_name} (${c.email})` : c.email}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2">
                    Or Lookup Client by Email
                  </label>
                  <form onSubmit={handleLookupClient} className="flex gap-2">
                    <input
                      type="email"
                      value={clientSearchEmail}
                      onChange={(e) => setClientSearchEmail(e.target.value)}
                      placeholder="client@example.com"
                      className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-medium focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={searchingClient || !clientSearchEmail.trim()}
                      className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-xs transition-all flex items-center gap-1.5"
                    >
                      <Search className="w-3.5 h-3.5" />
                      {searchingClient ? '...' : 'Find'}
                    </button>
                  </form>
                </div>
              </div>

              {searchError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 font-medium">
                  {searchError}
                </div>
              )}

              {selectedClient && (
                <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900 text-emerald-700 dark:text-emerald-300 flex items-center justify-center font-bold text-base flex-shrink-0">
                      {(selectedClient.display_name || selectedClient.email || 'C')[0].toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-extrabold text-slate-900 dark:text-white text-sm">
                          {selectedClient.display_name || 'Client'}
                        </span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {selectedClient.email}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          Goal:{' '}
                          <b className="text-slate-700 dark:text-slate-300 capitalize">
                            {selectedClient.goal || 'General'}
                          </b>
                        </span>
                        <span>•</span>
                        <span>
                          Level:{' '}
                          <b className="text-slate-700 dark:text-slate-300 capitalize">
                            {selectedClient.fitness_level || 'Intermediate'}
                          </b>
                        </span>
                        <span>•</span>
                        <span>
                          Target:{' '}
                          <b className="text-slate-700 dark:text-slate-300">
                            {selectedClient.training_days_per_week || 4} days/wk
                          </b>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div>
                    {selectedClient.active_plan ? (
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${
                          selectedClient.active_plan.status === 'completed'
                            ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                        }`}
                      >
                        {selectedClient.active_plan.status === 'completed' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Calendar className="w-3.5 h-3.5" />
                        )}
                        {selectedClient.active_plan.status === 'completed'
                          ? 'Completed Plan'
                          : 'Active Plan'}
                        : {selectedClient.active_plan.split_type.replace(/_/g, ' ')}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                        No Active Plan
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mode Switcher + Plan Metadata Controls */}
      <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5">
        {/* Top Row: Edit Existing vs Create New + Roll Over */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="inline-flex p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 self-start">
            <button
              type="button"
              disabled={!activeRecipientPlan}
              onClick={() => handleSwitchBuilderMode('edit')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                builderMode === 'edit'
                  ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit Existing Plan
            </button>
            <button
              type="button"
              onClick={() => handleSwitchBuilderMode('create')}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                builderMode === 'create'
                  ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Create New Plan
            </button>
          </div>

          {builderMode === 'edit' && editingPlan && (
            <div className="flex items-center gap-3 flex-wrap">
              <span
                className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
                  editingPlan.status === 'completed'
                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                }`}
              >
                {editingPlan.status === 'completed' ? '✓ Completed' : 'Active Plan'}
              </span>
              <button
                type="button"
                onClick={handleRolloverPlan}
                disabled={rollingOver}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-emerald-600 dark:bg-slate-800 dark:hover:bg-emerald-600 disabled:opacity-50 text-white font-bold text-xs shadow-xs transition-all"
              >
                <Copy className="w-3.5 h-3.5" />
                {rollingOver ? 'Rolling Over...' : 'Roll Over to Next Week'}
              </button>
            </div>
          )}
        </div>

        {/* Week Start & Split Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Week Starting Date (Monday)
            </label>
            <input
              type="date"
              value={weekStart}
              onChange={(e) => setWeekStart(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-sm font-medium focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
            />
            {builderMode === 'edit' && editingPlan?.created_by && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5 font-mono">
                Created by: {editingPlan.created_by}
                {editingPlan.updated_by ? ` • Updated by: ${editingPlan.updated_by}` : ''}
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2 flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              {builderMode === 'edit' ? 'Split Style Label' : 'Load Split Template'}
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {SPLIT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleApplyTemplate(opt.value)}
                  className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all truncate ${
                    splitType === opt.value
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {builderMode === 'edit' && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5">
                Changing split style updates the plan label without overwriting your days. To start fresh from a template, switch to &ldquo;Create New Plan&rdquo;.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Days & Exercises Builder */}
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Dumbbell className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              Training Days ({days.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Drag &amp; drop blocks to reorder within or across days, use arrows, or link adjacent movements into supersets.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddDay}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-emerald-700 dark:text-emerald-400 border border-slate-200 dark:border-slate-700 shadow-xs transition-all self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" /> Add Day
          </button>
        </div>

        {days.length === 0 ? (
          <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 space-y-3 shadow-xs">
            <Layers className="w-10 h-10 mx-auto text-emerald-600 dark:text-emerald-400 opacity-80" />
            <h3 className="font-bold text-base text-slate-900 dark:text-white">
              Custom Blank Routine
            </h3>
            <p className="text-xs max-w-md mx-auto text-slate-500 dark:text-slate-400">
              No training days added yet. Click &ldquo;Add First Day&rdquo; below to start defining workout days and movements.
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
          days.map((day) => (
            <div
              key={day.dayIndex}
              onDragOver={(e) => handleDayContainerDragOver(e, day.dayIndex)}
              className={`rounded-3xl bg-white dark:bg-slate-900 border shadow-xs transition-all ${
                dragOverTarget?.dayIndex === day.dayIndex && dragOverTarget?.isEndZone
                  ? 'border-emerald-500 ring-2 ring-emerald-500/30'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              {/* Day Header */}
              <div className="p-4 sm:p-5 bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-t-3xl">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  <span className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-extrabold text-xs flex items-center justify-center flex-shrink-0">
                    #{day.dayIndex}
                  </span>
                  <input
                    type="text"
                    value={day.dayLabel}
                    onChange={(e) => handleDayLabelChange(day.dayIndex, e.target.value)}
                    placeholder="e.g. Push Day"
                    className="bg-transparent text-lg font-bold text-slate-900 dark:text-white border-b border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-emerald-500 outline-none px-1 py-0.5 max-w-md w-full transition-all"
                  />
                  <span className="text-xs font-semibold text-slate-400 dark:text-slate-500 whitespace-nowrap hidden sm:inline">
                    ({day.exercises.length} movement{day.exercises.length === 1 ? '' : 's'})
                  </span>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => handleAddExerciseToDay(day.dayIndex)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 shadow-xs transition-all"
                  >
                    <Plus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> Add
                    Exercise
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveDay(day.dayIndex)}
                    title="Delete Day"
                    className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Exercises for this Day */}
              <div className="p-4 sm:p-5 space-y-3">
                {day.exercises.length === 0 ? (
                  <div
                    onDragOver={(e) => handleDayContainerDragOver(e, day.dayIndex)}
                    onDrop={(e) => handleDayContainerDrop(e, day.dayIndex, 0)}
                    className={`p-8 text-center rounded-2xl border-2 border-dashed transition-all space-y-2 ${
                      dragOverTarget?.dayIndex === day.dayIndex && dragOverTarget?.isEndZone
                        ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                        : 'bg-slate-50/50 dark:bg-slate-800/30 border-slate-200 dark:border-slate-700/80 text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    <p className="text-xs font-medium">
                      {draggedBlock
                        ? `Drop ${draggedBlock.label} here into ${day.dayLabel}`
                        : 'No exercises added to this day yet. Click "Add Exercise" above or drop a movement here.'}
                    </p>
                  </div>
                ) : (
                  (() => {
                    const dayBlocks = buildDayBlocks(toSupersetAdapters(day.exercises))

                    const renderExerciseRow = (
                      ex: BuilderExercise,
                      label: string,
                      options: {
                        isInSuperset: boolean
                        blockIndex: number
                        totalBlocks: number
                        groupId?: string
                        memberIndex?: number
                        totalMembers?: number
                      }
                    ) => {
                      const isLogged = ex.status === 'completed' || Boolean(ex.loggedAt)

                      return (
                        <div
                          key={ex.tempId}
                          className={`p-4 rounded-2xl border space-y-3 ${
                            options.isInSuperset
                              ? 'bg-white dark:bg-slate-900 border-indigo-200/80 dark:border-indigo-900/70'
                              : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {/* Top meta badges (Edit Mode log status, cardio tag, move-to-day, YouTube) */}
                          {(builderMode === 'edit' || days.length > 1 || ex.exerciseType === 'cardio') && (
                            <div className="flex items-center gap-2 flex-wrap">
                              {!options.isInSuperset && (
                                <span
                                  className="cursor-grab active:cursor-grabbing text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 -ml-1 p-0.5 rounded"
                                  title="Drag to reorder within day or move across days"
                                >
                                  <GripVertical className="w-4 h-4" />
                                </span>
                              )}

                              {ex.exerciseType === 'cardio' && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-orange-800 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/60 px-2 py-0.5 rounded border border-orange-200 dark:border-orange-800">
                                  <Activity className="w-3 h-3" />
                                  Cardio
                                </span>
                              )}

                              {builderMode === 'edit' && ex.plannedExerciseId && (
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                                    isLogged
                                      ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                                      : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {isLogged ? '✓ Logged' : 'Pending'}
                                </span>
                              )}

                              {days.length > 1 && (
                                <div className="flex items-center gap-1 ml-auto">
                                  <span className="text-[10px] uppercase font-bold text-slate-400 dark:text-slate-500">
                                    Day:
                                  </span>
                                  <select
                                    value={day.dayIndex}
                                    onChange={(e) => {
                                      const targetDay = parseInt(e.target.value, 10)
                                      if (targetDay !== day.dayIndex) {
                                        handleMoveSingleToDay(day.dayIndex, ex.tempId, targetDay)
                                      }
                                    }}
                                    className="text-[11px] font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg px-2 py-0.5 text-slate-700 dark:text-slate-300 outline-none focus:border-emerald-500 cursor-pointer"
                                    title="Move this movement to another day"
                                  >
                                    {days.map((d) => (
                                      <option key={d.dayIndex} value={d.dayIndex}>
                                        {d.dayLabel} (Day {d.dayIndex})
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}

                              {ex.youtubeUrl && (
                                <a
                                  href={ex.youtubeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 transition-colors"
                                  title="Watch form tutorial"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          )}

                          {/* Main Row: Label + Combobox + Targets + Controls */}
                          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                            <div className="flex items-center gap-2 flex-1 min-w-0">
                              <span
                                className={`text-xs font-mono font-bold flex-shrink-0 ${
                                  options.isInSuperset
                                    ? 'px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/90 text-indigo-700 dark:text-indigo-300'
                                    : 'text-slate-400 dark:text-slate-500 w-5'
                                }`}
                              >
                                {label}
                              </span>
                              <ExerciseCombobox
                                exercises={exercisesList}
                                selectedExerciseId={ex.exerciseId}
                                selectedExerciseName={ex.exerciseName}
                                placeholder={
                                  ex.exerciseName ? `e.g. ${ex.exerciseName}` : 'e.g. Bench Press'
                                }
                                onSelect={(chosen) =>
                                  handleSelectExercise(day.dayIndex, ex.tempId, chosen)
                                }
                                className="w-full sm:max-w-xs"
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-2.5">
                              {ex.exerciseType === 'cardio' ? (
                                <>
                                  <div className="flex items-center gap-1.5">
                                    <label className="text-[11px] font-bold text-orange-600 dark:text-orange-400 uppercase">
                                      Min:
                                    </label>
                                    <input
                                      type="number"
                                      min="1"
                                      value={ex.targetDurationMinutes ?? ''}
                                      onChange={(e) =>
                                        handleUpdateExercise(
                                          day.dayIndex,
                                          ex.tempId,
                                          'targetDurationMinutes',
                                          parsePositiveIntInput(e.target.value)
                                        )
                                      }
                                      placeholder="20"
                                      className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-orange-300 dark:border-orange-800 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white font-bold shadow-2xs"
                                    />
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                      Km:
                                    </label>
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.1"
                                      value={ex.targetDistanceKm ?? ''}
                                      onChange={(e) =>
                                        handleUpdateExercise(
                                          day.dayIndex,
                                          ex.tempId,
                                          'targetDistanceKm',
                                          parseNonNegativeDecimalInput(e.target.value)
                                        )
                                      }
                                      placeholder="opt"
                                      className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white placeholder-slate-400 font-bold shadow-2xs"
                                    />
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                      Pace/Zone:
                                    </label>
                                    <input
                                      type="text"
                                      value={ex.targetIntensity ?? ''}
                                      onChange={(e) =>
                                        handleUpdateExercise(
                                          day.dayIndex,
                                          ex.tempId,
                                          'targetIntensity',
                                          e.target.value
                                        )
                                      }
                                      placeholder="e.g. Zone 2"
                                      className="w-28 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-white placeholder-slate-400 font-medium shadow-2xs"
                                    />
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div className="flex items-center gap-1.5">
                                    <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                      Sets:
                                    </label>
                                    <input
                                      type="number"
                                      min="1"
                                      max="15"
                                      value={ex.targetSets}
                                      onChange={(e) =>
                                        handleUpdateExercise(
                                          day.dayIndex,
                                          ex.tempId,
                                          'targetSets',
                                          parseInt(e.target.value, 10) || 1
                                        )
                                      }
                                      className="w-14 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white font-bold shadow-2xs"
                                    />
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                      Reps:
                                    </label>
                                    <input
                                      type="text"
                                      value={ex.targetReps}
                                      onChange={(e) =>
                                        handleUpdateExercise(
                                          day.dayIndex,
                                          ex.tempId,
                                          'targetReps',
                                          e.target.value
                                        )
                                      }
                                      placeholder="8-10"
                                      className="w-20 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white font-bold shadow-2xs"
                                    />
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                      Kg:
                                    </label>
                                    <input
                                      type="number"
                                      step="0.5"
                                      value={ex.targetWeightKg}
                                      onChange={(e) =>
                                        handleUpdateExercise(
                                          day.dayIndex,
                                          ex.tempId,
                                          'targetWeightKg',
                                          parseFloat(e.target.value) || 0
                                        )
                                      }
                                      className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-emerald-700 dark:text-emerald-400 font-extrabold shadow-2xs"
                                    />
                                  </div>
                                </>
                              )}

                              {!options.isInSuperset && (
                                <div className="flex items-center gap-1.5">
                                  <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase">
                                    Rest(s):
                                  </label>
                                  <input
                                    type="number"
                                    min="0"
                                    step="5"
                                    inputMode="numeric"
                                    value={ex.restSeconds ?? ''}
                                    onChange={(e) =>
                                      handleUpdateRestSeconds(
                                        day.dayIndex,
                                        ex.tempId,
                                        parseRestSecondsInput(e.target.value)
                                      )
                                    }
                                    placeholder="opt"
                                    className="w-16 px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-center text-slate-900 dark:text-white placeholder-slate-400 font-bold shadow-2xs"
                                  />
                                </div>
                              )}

                              {/* Row Controls */}
                              <div className="flex items-center gap-0.5 ml-auto lg:ml-0">
                                {!options.isInSuperset ? (
                                  <>
                                    {options.blockIndex < options.totalBlocks - 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleLinkBlockWithNext(day.dayIndex, options.blockIndex)
                                        }
                                        title="Group into superset with next exercise"
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800 transition-colors mr-1"
                                      >
                                        <Link2 className="w-3 h-3" />
                                        <span className="hidden sm:inline">Superset</span>
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={options.blockIndex === 0}
                                      onClick={() =>
                                        handleMoveBlock(
                                          day.dayIndex,
                                          options.blockIndex,
                                          day.dayIndex,
                                          options.blockIndex - 1
                                        )
                                      }
                                      title="Move up"
                                      className={`p-1 rounded-lg ${
                                        options.blockIndex === 0
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400'
                                      }`}
                                    >
                                      <ChevronUp className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={options.blockIndex === options.totalBlocks - 1}
                                      onClick={() =>
                                        handleMoveBlock(
                                          day.dayIndex,
                                          options.blockIndex,
                                          day.dayIndex,
                                          options.blockIndex + 1
                                        )
                                      }
                                      title="Move down"
                                      className={`p-1 rounded-lg ${
                                        options.blockIndex === options.totalBlocks - 1
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-slate-500 hover:text-emerald-600 dark:text-slate-400 dark:hover:text-emerald-400'
                                      }`}
                                    >
                                      <ChevronDown className="w-4 h-4" />
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      disabled={(options.memberIndex ?? 0) === 0}
                                      onClick={() =>
                                        options.groupId &&
                                        handleMoveSupersetMember(
                                          day.dayIndex,
                                          options.groupId,
                                          options.memberIndex ?? 0,
                                          (options.memberIndex ?? 0) - 1
                                        )
                                      }
                                      title="Move up inside superset"
                                      className={`p-1 rounded-lg ${
                                        (options.memberIndex ?? 0) === 0
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400'
                                      }`}
                                    >
                                      <ChevronUp className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        (options.memberIndex ?? 0) ===
                                        (options.totalMembers ?? 1) - 1
                                      }
                                      onClick={() =>
                                        options.groupId &&
                                        handleMoveSupersetMember(
                                          day.dayIndex,
                                          options.groupId,
                                          options.memberIndex ?? 0,
                                          (options.memberIndex ?? 0) + 1
                                        )
                                      }
                                      title="Move down inside superset"
                                      className={`p-1 rounded-lg ${
                                        (options.memberIndex ?? 0) ===
                                        (options.totalMembers ?? 1) - 1
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400'
                                      }`}
                                    >
                                      <ChevronDown className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleUnlinkExercise(day.dayIndex, ex.tempId)}
                                      title="Remove from superset"
                                      className="p-1 rounded-lg text-slate-400 hover:text-amber-600 dark:hover:text-amber-400"
                                    >
                                      <Unlink className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleRemoveExercise(day.dayIndex, ex.tempId)}
                                  title="Remove exercise"
                                  className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 p-1 rounded-lg"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Coaching Notes */}
                          <input
                            type="text"
                            value={ex.coachingNotes}
                            onChange={(e) =>
                              handleUpdateExercise(
                                day.dayIndex,
                                ex.tempId,
                                'coachingNotes',
                                e.target.value
                              )
                            }
                            placeholder="Coaching notes / cues (e.g. 2 sec pause at chest, explode up)"
                            className="w-full px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs text-slate-700 dark:text-slate-300 placeholder-slate-400 focus:border-emerald-500 outline-none shadow-2xs"
                          />

                          {/* Athlete Log & Audit Info (Edit Mode) */}
                          {(ex.actualLog || ex.updatedBy) && (() => {
                            const activeBodyProfile =
                              assignTarget === 'client' ? selectedClient : userProfile
                            const cardioCalorieRes =
                              ex.exerciseType === 'cardio' && ex.actualLog
                                ? estimateCardioCaloriesFromLog(
                                    ex.actualLog,
                                    activeBodyProfile,
                                    ex.targetDurationMinutes
                                  )
                                : null
                            return (
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70 text-[11px]">
                                {ex.actualLog ? (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                      Athlete Log: <span className="font-mono">{ex.actualLog}</span>
                                    </span>
                                    {cardioCalorieRes?.status === 'ok' && (
                                      <span
                                        title={formatCalorieTooltip(cardioCalorieRes)}
                                        className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200/80 dark:border-orange-800/80 tabular-nums"
                                      >
                                        <Flame className="w-2.5 h-2.5 text-orange-500 dark:text-orange-400" />
                                        ~{cardioCalorieRes.calories} kcal
                                      </span>
                                    )}
                                  </div>
                                ) : (
                                  <span />
                                )}
                                {ex.updatedBy && (
                                  <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono">
                                    Updated by: {ex.updatedBy}
                                  </span>
                                )}
                              </div>
                            )
                          })()}
                        </div>
                      )
                    }

                    return (
                      <>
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
                                  <div className="h-1 bg-emerald-500 rounded-full mb-1.5 shadow-sm shadow-emerald-500/50 animate-pulse" />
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
                                  className={isDragged ? 'opacity-30 scale-[0.98] transition-all' : ''}
                                >
                                  {renderExerciseRow(ex, `${block.slotNumber}.`, {
                                    isInSuperset: false,
                                    blockIndex: bIdx,
                                    totalBlocks: dayBlocks.length,
                                  })}
                                </div>
                              </div>
                            )
                          }

                          const firstLabel = block.exercises[0]?.subLabel
                          const lastLabel = block.exercises[block.exercises.length - 1]?.subLabel
                          const lastMember = block.exercises[block.exercises.length - 1]?.exercise.raw

                          return (
                            <div key={block.groupId} className="relative">
                              {isOverBefore && (
                                <div className="h-1 bg-indigo-500 rounded-full mb-1.5 shadow-sm shadow-indigo-500/50 animate-pulse" />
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
                                className={`rounded-2xl border-2 border-l-4 border-indigo-200/90 dark:border-indigo-800/80 border-l-indigo-500 dark:border-l-indigo-400 bg-indigo-50/35 dark:bg-indigo-950/20 p-3 sm:p-4 space-y-2 transition-all ${
                                  isDragged ? 'opacity-30 scale-[0.98]' : ''
                                }`}
                              >
                                {/* Superset Header */}
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className="cursor-grab active:cursor-grabbing p-0.5 text-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 rounded"
                                      title="Drag entire superset within day or across days"
                                    >
                                      <GripVertical className="w-4 h-4" />
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700">
                                      <Link2 className="w-3 h-3" />
                                      Superset {firstLabel}–{lastLabel}
                                    </span>
                                  </div>

                                  <div className="flex items-center gap-1.5">
                                    {bIdx < dayBlocks.length - 1 && (
                                      <button
                                        type="button"
                                        onClick={() => handleLinkBlockWithNext(day.dayIndex, bIdx)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-900 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-700 transition-colors"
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
                                      className={`p-1 rounded-lg ${
                                        bIdx === 0
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'
                                      }`}
                                    >
                                      <ChevronUp className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={bIdx === dayBlocks.length - 1}
                                      onClick={() =>
                                        handleMoveBlock(day.dayIndex, bIdx, day.dayIndex, bIdx + 1)
                                      }
                                      title="Move superset down"
                                      className={`p-1 rounded-lg ${
                                        bIdx === dayBlocks.length - 1
                                          ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed'
                                          : 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/50'
                                      }`}
                                    >
                                      <ChevronDown className="w-4 h-4" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUngroupSuperset(day.dayIndex, block.groupId)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:text-amber-700 dark:hover:text-amber-300 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/40 border border-slate-200 dark:border-slate-700 transition-colors"
                                    >
                                      <Unlink className="w-3 h-3" /> Ungroup
                                    </button>
                                  </div>
                                </div>

                                {/* Superset Members + Connectors */}
                                <div>
                                  {block.exercises.map((member, mIdx) => (
                                    <div key={member.exercise.id}>
                                      {renderExerciseRow(member.exercise.raw, member.subLabel, {
                                        isInSuperset: true,
                                        blockIndex: bIdx,
                                        totalBlocks: dayBlocks.length,
                                        groupId: block.groupId,
                                        memberIndex: mIdx,
                                        totalMembers: block.exercises.length,
                                      })}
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

                                {/* Optional Rest Between Rounds */}
                                {lastMember && (
                                  <div className="pt-1 flex items-center justify-end gap-2 text-xs">
                                    <Clock className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
                                    <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                                      Rest between rounds (optional):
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
                                      className="w-16 px-2 py-1 rounded-lg bg-white dark:bg-slate-800 border border-indigo-200 dark:border-slate-700 text-center font-mono text-xs font-bold text-slate-900 dark:text-white placeholder-slate-400 focus:border-indigo-500 outline-none"
                                    />
                                    <span className="text-slate-500 dark:text-slate-400">s</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          )
                        })}

                        {/* End-of-Day Drop Zone when dragging */}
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
                            className={`mt-2 py-2.5 px-4 rounded-xl border-2 border-dashed text-center transition-all ${
                              dragOverTarget?.dayIndex === day.dayIndex &&
                              dragOverTarget?.isEndZone
                                ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 ring-2 ring-emerald-500/30'
                                : 'border-slate-300 dark:border-slate-700 text-slate-400 hover:border-slate-400 dark:hover:border-slate-600 bg-slate-50/40 dark:bg-slate-800/20'
                            }`}
                          >
                            <p className="text-xs font-semibold flex items-center justify-center gap-1.5">
                              <ArrowUpDown className="w-3.5 h-3.5" />
                              Drop here to move {draggedBlock.label} to end of {day.dayLabel}
                            </p>
                          </div>
                        )}
                      </>
                    )
                  })()
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="flex items-center justify-end gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => navigate(cancelDestination)}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handlePrimarySubmit}
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
        >
          <Check className="w-4 h-4 stroke-[3]" />
          {primaryButtonLabel()}
        </button>
      </div>

      {/* Confirmation Modal when creating a new plan over an existing active plan */}
      {showConfirmModal && activeRecipientPlan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="relative w-full max-w-lg rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 sm:p-8 space-y-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 flex items-center justify-center flex-shrink-0 border border-amber-200 dark:border-amber-800">
                <AlertTriangle className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div className="space-y-1">
                <h3 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                  Replace Active Workout Plan?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isCoach && assignTarget === 'client'
                    ? 'This client already has an ongoing active training split.'
                    : 'You already have an active training split scheduled.'}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs sm:text-sm text-slate-700 dark:text-slate-300 space-y-2">
              <p>
                <span className="font-bold text-slate-900 dark:text-white">
                  {isCoach && assignTarget === 'client'
                    ? selectedClient?.display_name || selectedClient?.email || 'This client'
                    : 'Your account'}
                </span>{' '}
                currently has an active workout routine:
              </p>
              <div className="pl-3 border-l-2 border-amber-500 font-mono text-xs text-amber-900 dark:text-amber-200">
                <p className="font-bold uppercase tracking-wider">
                  {activeRecipientPlan.split_type.replace(/_/g, ' ')}
                </p>
                <p className="text-slate-600 dark:text-slate-400">
                  Week of {activeRecipientPlan.week_start}
                </p>
              </div>
              <p className="pt-1 text-slate-600 dark:text-slate-400">
                Creating a new plan for the same week will overwrite it. If you want to modify targets while keeping logged workouts intact, use{' '}
                <strong className="text-slate-800 dark:text-slate-200">Edit Existing Plan</strong> instead.
              </p>
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-sm transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowConfirmModal(false)
                  await executeCreatePlan()
                }}
                disabled={saving}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-sm shadow-md shadow-amber-600/20 transition-all flex items-center justify-center gap-2"
              >
                <Check className="w-4 h-4 stroke-[3]" />
                {saving ? 'Replacing...' : 'Yes, Replace Active Plan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
