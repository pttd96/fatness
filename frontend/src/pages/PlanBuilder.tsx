import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  Bookmark,
  BookmarkPlus,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Dumbbell,
  Edit3,
  FolderOpen,
  GripVertical,
  Layers,
  Link2,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlink,
  User,
  Users,
  Wand2,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { SupersetConnector } from '../components/SupersetConnector'
import { PlanBuilderRow } from '../components/PlanBuilderRow'
import { SavePlanModal } from '../components/SavePlanModal'
import { SavedPlansDrawer } from '../components/SavedPlansDrawer'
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
  builderDaysToSavedPlanExercises,
  builderDaysToUpdatePayload,
  computeDayStats,
  fromSupersetAdapters,
  getMondayOfCurrentWeek,
  mapTemplateDays,
  moveBlockAcrossDays,
  moveSingleExerciseToDay,
  normalizeSplitType,
  planToBuilderDays,
  savedPlanToBuilderDays,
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
import { useAuth } from '../hooks/useAuth'

const SPLIT_OPTIONS: { value: SplitType; label: string }[] = [
  { value: 'push_pull_legs', label: 'Push Pull Legs' },
  { value: 'upper_lower', label: 'Upper Lower' },
  { value: 'bro_split', label: 'Bro Split' },
  { value: 'full_body', label: 'Full Body' },
  { value: 'custom', label: 'Custom' },
]

export function PlanBuilder() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { isCoach } = useAuth()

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

  // UX Chrome State: Collapsible Setup Drawer, Day Focus Filter, Collapsed Days, Dirty Tracking
  const [setupOpen, setSetupOpen] = useState<boolean>(urlMode === 'new')
  const [focusedDayIndex, setFocusedDayIndex] = useState<number | null>(null)
  const [collapsedDays, setCollapsedDays] = useState<Record<number, boolean>>({})
  const [savedSnapshot, setSavedSnapshot] = useState<string>('')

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

  // Saved Plans Collection State
  const [savedPlans, setSavedPlans] = useState<SavedPlanSummary[]>([])
  const [savedPlansCount, setSavedPlansCount] = useState(0)
  const [savedPlansLimit, setSavedPlansLimit] = useState<number>(isCoach ? 20 : 5)
  const [loadingSavedPlans, setLoadingSavedPlans] = useState(false)
  const [loadingSavedPlanId, setLoadingSavedPlanId] = useState<string | null>(null)
  const [deletingSavedPlanId, setDeletingSavedPlanId] = useState<string | null>(null)
  const [isSavedPlansDrawerOpen, setIsSavedPlansDrawerOpen] = useState(false)
  const [isSavePlanModalOpen, setIsSavePlanModalOpen] = useState(false)
  const [linkedSavedPlan, setLinkedSavedPlan] = useState<{
    id: string
    name: string
    description: string | null
  } | null>(null)
  const [pendingLoadPlan, setPendingLoadPlan] = useState<SavedPlanSummary | null>(null)
  const skipNextUrlSyncRef = useRef(false)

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

  const currentSnapshot = useMemo(
    () => serializeBuilderDraft(weekStart, splitType, days),
    [weekStart, splitType, days]
  )
  const isDirty = savedSnapshot !== '' && currentSnapshot !== savedSnapshot

  const showNotice = useCallback((msg: string) => {
    setBannerNotice(msg)
    setTimeout(() => {
      setBannerNotice((prev) => (prev === msg ? null : prev))
    }, 4500)
  }, [])

  const refreshSavedPlans = useCallback(async () => {
    setLoadingSavedPlans(true)
    try {
      const resp = await api.savedPlans.list()
      setSavedPlans(resp.items || [])
      setSavedPlansCount(resp.count ?? (resp.items?.length || 0))
      setSavedPlansLimit(resp.limit ?? (isCoach ? 20 : 5))
    } catch (err) {
      console.error('Failed to load saved plans:', err)
    } finally {
      setLoadingSavedPlans(false)
    }
  }, [isCoach])

  useEffect(() => {
    refreshSavedPlans()
  }, [refreshSavedPlans])

  const hydrateFromExistingPlan = useCallback((plan: WeeklyPlanWithExercises) => {
    const nextSplit = normalizeSplitType(plan.split_type)
    const hydratedDays = planToBuilderDays(plan)
    const finalDays =
      hydratedDays.length > 0
        ? hydratedDays
        : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }]

    setBuilderMode('edit')
    setEditingPlan(plan)
    setLinkedSavedPlan(null)
    setWeekStart(plan.week_start)
    setSplitType(nextSplit)
    setDays(finalDays)
    setSavedSnapshot(serializeBuilderDraft(plan.week_start, nextSplit, finalDays))
    setFocusedDayIndex(null)
    setCollapsedDays({})
    setSetupOpen(false) // Auto-collapse setup drawer in Edit Mode so Day #1 starts above the fold
    setErrorBanner(null)
  }, [])

  const hydrateForNewPlan = useCallback((catalog: Exercise[], preferredSplit?: string | null) => {
    const chosenSplit = normalizeSplitType(preferredSplit || 'push_pull_legs')
    const nextWeek = getMondayOfCurrentWeek()
    const nextDays =
      chosenSplit === 'custom'
        ? []
        : mapTemplateDays(SPLIT_TEMPLATES[chosenSplit] || [], catalog)

    setBuilderMode('create')
    setEditingPlan(null)
    setLinkedSavedPlan(null)
    setWeekStart(nextWeek)
    setSplitType(chosenSplit)
    setDays(nextDays)
    setSavedSnapshot(serializeBuilderDraft(nextWeek, chosenSplit, nextDays))
    setFocusedDayIndex(null)
    setCollapsedDays({})
    setSetupOpen(true) // Auto-expand setup drawer in Create Mode for week & template selection
    setErrorBanner(null)
  }, [])

  // Initial data load (catalog + personal/client context based on URL params)
  useEffect(() => {
    if (skipNextUrlSyncRef.current) {
      skipNextUrlSyncRef.current = false
      return
    }

    let cancelled = false

    async function init() {
      setLoadingContext(true)
      setErrorBanner(null)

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

      let ownPlan: WeeklyPlanWithExercises | null = null
      try {
        ownPlan = await api.plans.getCurrent()
      } catch {
        ownPlan = null
      }
      if (cancelled) return
      setPersonalPlan(ownPlan)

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
  }, [
    isCoach,
    urlClientId,
    urlMode,
    urlRolledOver,
    hydrateFromExistingPlan,
    hydrateForNewPlan,
    showNotice,
  ])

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
      setSearchParams({ mode: 'new' }, { replace: true })
      hydrateForNewPlan(catalogRef.current)
      setSetupOpen(true)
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

  const handleApplyTemplate = (type: SplitType) => {
    setSplitType(type)
    if (builderMode === 'edit') return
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

  // Day CRUD & Collapse Helpers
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

  const allCollapsed = days.length > 0 && days.every((d) => Boolean(collapsedDays[d.dayIndex]))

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

  // Exercise CRUD & Superset Handlers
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

  // HTML5 Drag & Drop Handlers (block-level, supports cross-day & drop-on-collapsed-day)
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

  // Saved Plan Collection Handlers
  const handleOpenSavePlanModal = () => {
    if (days.length === 0 || days.every((d) => d.exercises.length === 0)) {
      setErrorBanner('Please add at least one day and exercise before saving to your library.')
      return
    }
    setErrorBanner(null)
    setIsSavePlanModalOpen(true)
  }

  const handleCreateSavedPlan = async (name: string, description: string | null) => {
    const formattedExercises = builderDaysToSavedPlanExercises(days)
    const created = await api.savedPlans.create({
      name,
      description,
      split_type: splitType,
      exercises: formattedExercises,
    })
    setLinkedSavedPlan({
      id: created.id,
      name: created.name,
      description: created.description,
    })
    await refreshSavedPlans()
    showNotice(`Saved "${created.name}" to your library!`)
  }

  const handleUpdateSavedPlan = async (
    id: string,
    name: string,
    description: string | null
  ) => {
    const formattedExercises = builderDaysToSavedPlanExercises(days)
    const updated = await api.savedPlans.update(id, {
      name,
      description,
      split_type: splitType,
      exercises: formattedExercises,
    })
    setLinkedSavedPlan({
      id: updated.id,
      name: updated.name,
      description: updated.description,
    })
    await refreshSavedPlans()
    showNotice(`Updated saved plan "${updated.name}" in your library!`)
  }

  const handleDeleteSavedPlan = async (plan: SavedPlanSummary) => {
    const confirmed = window.confirm(
      `Delete "${plan.name}" from your saved plans? Existing active weekly plans will not be affected.`
    )
    if (!confirmed) return

    setDeletingSavedPlanId(plan.id)
    try {
      await api.savedPlans.delete(plan.id)
      if (linkedSavedPlan?.id === plan.id) {
        setLinkedSavedPlan(null)
      }
      await refreshSavedPlans()
      showNotice(`Deleted "${plan.name}" from your library.`)
    } catch (err: any) {
      setErrorBanner(err.message || 'Failed to delete saved plan.')
    } finally {
      setDeletingSavedPlanId(null)
    }
  }

  const executeLoadSavedPlan = async (summary: SavedPlanSummary) => {
    setLoadingSavedPlanId(summary.id)
    setErrorBanner(null)
    try {
      const fullPlan = await api.savedPlans.get(summary.id)
      const nextSplit = normalizeSplitType(fullPlan.split_type)
      const hydratedDays = savedPlanToBuilderDays(fullPlan)
      const finalDays =
        hydratedDays.length > 0
          ? hydratedDays
          : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }]
      const nextWeek = getMondayOfCurrentWeek()

      const params: Record<string, string> = { mode: 'new' }
      if (isCoach && assignTarget === 'client' && selectedClient) {
        params.clientId = selectedClient.client_id
      }
      if (urlMode !== 'new') {
        skipNextUrlSyncRef.current = true
        setSearchParams(params, { replace: true })
      }

      setBuilderMode('create')
      setEditingPlan(null)
      setWeekStart(nextWeek)
      setSplitType(nextSplit)
      setDays(finalDays)
      setSavedSnapshot(serializeBuilderDraft(nextWeek, nextSplit, finalDays))
      setLinkedSavedPlan({
        id: fullPlan.id,
        name: fullPlan.name,
        description: fullPlan.description,
      })
      setFocusedDayIndex(null)
      setCollapsedDays({})
      setSetupOpen(false)
      setIsSavedPlansDrawerOpen(false)
      setPendingLoadPlan(null)
      showNotice(
        activeRecipientPlan
          ? `Loaded "${fullPlan.name}" in Create New mode. Your active plan stays untouched until you Save & Activate.`
          : `Loaded "${fullPlan.name}" into Plan Builder!`
      )
    } catch (err: any) {
      setErrorBanner(err.message || 'Failed to load saved plan.')
    } finally {
      setLoadingSavedPlanId(null)
    }
  }

  const requestLoadSavedPlan = (plan: SavedPlanSummary) => {
    if (activeRecipientPlan || isDirty) {
      setIsSavedPlansDrawerOpen(false)
      setPendingLoadPlan(plan)
      return
    }
    executeLoadSavedPlan(plan)
  }

  // Save Flows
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
      setSetupOpen(true)
      setErrorBanner('Please select or look up a client in Plan Setup before saving.')
      return
    }

    if (builderMode === 'edit' && editingPlan) {
      await executeUpdateExistingPlan()
      return
    }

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

  const recipientDisplayName =
    isCoach && assignTarget === 'client'
      ? selectedClient?.display_name || selectedClient?.email || 'Select Client'
      : 'Personal Plan'

  const primaryButtonLabel = () => {
    if (saving) {
      if (builderMode === 'edit') return 'Saving...'
      return isCoach && assignTarget === 'client' ? 'Assigning...' : 'Creating...'
    }
    if (builderMode === 'edit') return 'Save Changes'
    return isCoach && assignTarget === 'client' ? 'Assign Plan' : 'Save & Activate'
  }

  const visibleDays =
    focusedDayIndex === null ? days : days.filter((d) => d.dayIndex === focusedDayIndex)

  const totalExercisesCount = days.reduce((sum, d) => sum + d.exercises.length, 0)

  if (loadingContext) {
    return (
      <div className="max-w-5xl mx-auto py-24 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mr-3" />
        Loading Plan Builder...
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto space-y-5 pb-24">
      {/* Sticky Slim Workspace Toolbar */}
      <div className="sticky top-[68px] z-30 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-800 shadow-sm px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Left: Back link, Recipient context pill, Mode & Week, Unsaved dot */}
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          {isCoach && assignTarget === 'client' && (
            <Link
              to={cancelDestination}
              title="Back to Clients"
              className="p-1.5 rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex-shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
          )}

          {/* Recipient Pill (clickable to expand Setup Drawer) */}
          <button
            type="button"
            onClick={() => setSetupOpen((prev) => !prev)}
            className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-100/90 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700/80 border border-slate-200/80 dark:border-slate-700 transition-all max-w-[220px]"
            title="Click to configure recipient, mode, week, or template"
          >
            <span className="w-5 h-5 rounded-lg bg-emerald-600 text-white text-[11px] font-black flex items-center justify-center flex-shrink-0">
              {isCoach && assignTarget === 'client' ? (
                (selectedClient?.display_name || selectedClient?.email || '?')[0].toUpperCase()
              ) : (
                <User className="w-3 h-3" />
              )}
            </span>
            <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
              {recipientDisplayName}
            </span>
          </button>

          {/* Mode + Week Summary Pill */}
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold border ${
              builderMode === 'edit'
                ? 'bg-emerald-50/80 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/80'
                : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
            }`}
          >
            {builderMode === 'edit' ? (
              <>
                <Edit3 className="w-3 h-3" />
                <span>Week of {weekStart}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                <span>New Plan · {weekStart}</span>
              </>
            )}
          </span>

          {/* Linked Saved Plan Pill */}
          {linkedSavedPlan && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/80 max-w-[190px]">
              <Bookmark className="w-3 h-3 flex-shrink-0" />
              <span className="truncate" title={`From saved plan: ${linkedSavedPlan.name}`}>
                {linkedSavedPlan.name}
              </span>
              <button
                type="button"
                onClick={() => setLinkedSavedPlan(null)}
                title="Unlink from saved plan"
                className="p-0.5 rounded hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors flex-shrink-0"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          )}

          {/* Unsaved Changes Indicator */}
          {isDirty && (
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/80">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              Unsaved
            </span>
          )}
        </div>

        {/* Right: Saved Plans, Save to Library, Plan Setup toggle, Roll Over, Save CTA */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap self-end sm:self-auto">
          <button
            type="button"
            onClick={() => setIsSavedPlansDrawerOpen(true)}
            title={`Open your saved plans (${savedPlansCount}/${savedPlansLimit})`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 transition-all"
          >
            <FolderOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span className="hidden lg:inline">Saved Plans</span>
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-extrabold bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              {savedPlansCount}/{savedPlansLimit}
            </span>
          </button>

          <button
            type="button"
            onClick={handleOpenSavePlanModal}
            title="Save current plan to your reusable library"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 border-emerald-200/90 dark:border-emerald-800/80 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-all"
          >
            <BookmarkPlus className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Save to Library</span>
          </button>

          <button
            type="button"
            onClick={() => setSetupOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all ${
              setupOpen
                ? 'bg-slate-900 dark:bg-slate-700 text-white border-slate-900 dark:border-slate-600'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Plan Setup</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                setupOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {builderMode === 'edit' && editingPlan && (
            <button
              type="button"
              onClick={handleRolloverPlan}
              disabled={rollingOver}
              title="Copy this plan to next week with fresh logs"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-xs transition-all"
            >
              <Copy className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden md:inline">
                {rollingOver ? 'Rolling...' : 'Roll Over'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={handlePrimarySubmit}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            {primaryButtonLabel()}
          </button>
        </div>
      </div>

      {/* Notices & Errors */}
      {bannerNotice && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs sm:text-sm font-semibold flex items-center gap-2.5 shadow-xs animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
          <span>{bannerNotice}</span>
        </div>
      )}

      {errorBanner && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-semibold flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* Collapsible Plan Setup Drawer (Recipient, Mode, Week Start, Split Templates) */}
      {setupOpen && (
        <div className="p-5 sm:p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-5 animate-in fade-in slide-in-from-top-1 duration-150">
          {/* Row 1: Mode Switcher + Coach Recipient Switcher */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-3 flex-wrap">
              {/* Builder Mode Segmented Control */}
              <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                <button
                  type="button"
                  disabled={!activeRecipientPlan}
                  onClick={() => handleSwitchBuilderMode('edit')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    builderMode === 'edit'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed'
                  }`}
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Existing
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchBuilderMode('create')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    builderMode === 'create'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Create New
                </button>
              </div>

              {builderMode === 'edit' && editingPlan && (
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
                    editingPlan.status === 'completed'
                      ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                      : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                  }`}
                >
                  {editingPlan.status === 'completed' ? '✓ Completed' : 'Active'}
                </span>
              )}
            </div>

            {isCoach && (
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 flex items-center gap-1">
                  <Users className="w-3.5 h-3.5" /> Recipient:
                </span>
                <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => handleSwitchTarget('myself')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      assignTarget === 'myself'
                        ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Myself
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchTarget('client')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      assignTarget === 'client'
                        ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Client
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Row 2: Coach Client Picker (only when coach targeting client) */}
          {isCoach && assignTarget === 'client' && (
            <div className="space-y-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                    Assigned Clients {coachClients.length > 0 && `(${coachClients.length})`}
                  </label>
                  <select
                    value={selectedClient?.client_id || ''}
                    onChange={(e) => handleSelectClientFromDropdown(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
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
                  <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5">
                    Or Lookup by Email
                  </label>
                  <form onSubmit={handleLookupClient} className="flex gap-2">
                    <input
                      type="email"
                      value={clientSearchEmail}
                      onChange={(e) => setClientSearchEmail(e.target.value)}
                      placeholder="client@example.com"
                      className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-medium focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={searchingClient || !clientSearchEmail.trim()}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs transition-all flex items-center gap-1"
                    >
                      <Search className="w-3.5 h-3.5" />
                      {searchingClient ? '...' : 'Find'}
                    </button>
                  </form>
                </div>
              </div>

              {searchError && (
                <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300 font-medium">
                  {searchError}
                </div>
              )}

              {selectedClient && (
                <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-800/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {selectedClient.display_name || 'Client'}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {selectedClient.email}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">•</span>
                    <span className="capitalize text-slate-600 dark:text-slate-300">
                      {selectedClient.goal || 'General'} ·{' '}
                      {selectedClient.fitness_level || 'Intermediate'} ·{' '}
                      {selectedClient.training_days_per_week || 4}d/wk
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Row 3: Week Starting Date & Split Style / Templates */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            <div className="md:col-span-4">
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Week Starting (Monday)
              </label>
              <input
                type="date"
                value={weekStart}
                onChange={(e) => setWeekStart(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold focus:border-emerald-500 focus:bg-white dark:focus:bg-slate-700 outline-none"
              />
              {builderMode === 'edit' && editingPlan?.created_by && (
                <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1.5 font-mono truncate">
                  Created by {editingPlan.created_by}
                </p>
              )}
            </div>

            <div className="md:col-span-8">
              <label className="block text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                <Wand2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {builderMode === 'edit' ? 'Split Style Label' : 'Load Split Template'}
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
              {builderMode === 'edit' && (
                <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5">
                  Updating the split label keeps all your existing days and workout logs intact.
                </p>
              )}
            </div>
          </div>

          {/* Row 4: Quick-Load from My Saved Plans */}
          {savedPlans.length > 0 && (
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
                  <FolderOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Load from My Saved Plans ({savedPlansCount}/{savedPlansLimit})
                </span>
                <button
                  type="button"
                  onClick={() => setIsSavedPlansDrawerOpen(true)}
                  className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  Manage all →
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {savedPlans.slice(0, 4).map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    disabled={Boolean(loadingSavedPlanId)}
                    onClick={() => requestLoadSavedPlan(sp)}
                    className={`text-left p-2.5 rounded-xl border transition-all group ${
                      linkedSavedPlan?.id === sp.id
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700'
                        : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-700 hover:bg-white dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-400">
                        {sp.name}
                      </span>
                      <Download className="w-3 h-3 text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 flex-shrink-0" />
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                      {sp.day_count}d · {sp.exercise_count} ex · {sp.split_type.replace(/_/g, ' ')}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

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

                  {/* Day Summary Pills & Actions */}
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
                      {builderMode === 'edit' && stats.exerciseCount > 0 && (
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

                {/* Collapsed Drag Drop Cue */}
                {isCollapsed && draggedBlock && isDropHighlighted && (
                  <div className="px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/40 rounded-b-2xl flex items-center justify-center gap-1.5 border-t border-emerald-200/70 dark:border-emerald-800/70">
                    <ArrowUpDown className="w-3.5 h-3.5" />
                    Drop {draggedBlock.label} into {day.dayLabel}
                  </div>
                )}

                {/* Expanded Day Body */}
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
                        {/* Quiet Desktop Column Header Strip */}
                        <div className="hidden lg:grid lg:grid-cols-[minmax(0,1fr)_272px_76px_156px] gap-3 px-4 py-2 bg-slate-50/40 dark:bg-slate-900/60 border-b border-slate-100 dark:border-slate-800/80 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500 select-none">
                          <span className="pl-7">Movement</span>
                          <span>Targets (Sets × Reps · Load / Cardio)</span>
                          <span className="text-center">Rest</span>
                          <span className="text-right">Actions</span>
                        </div>

                        {/* Clean Divider List of Blocks */}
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
                                      isEditMode={builderMode === 'edit'}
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

                            // Indigo Superset Container Block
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
                                  {/* Superset Header */}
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

                                  {/* Superset Members + Connectors */}
                                  <div>
                                    {block.exercises.map((member, mIdx) => (
                                      <div key={member.exercise.id}>
                                        <PlanBuilderRow
                                          exercise={member.exercise.raw}
                                          slotLabel={member.subLabel}
                                          dayIndex={day.dayIndex}
                                          allDays={days}
                                          exercisesList={exercisesList}
                                          isEditMode={builderMode === 'edit'}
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

                                  {/* Optional Rest Between Rounds */}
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

      {/* Subtle Footer Summary & Action Bar */}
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
            onClick={() => navigate(cancelDestination)}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handlePrimarySubmit}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            {primaryButtonLabel()}
          </button>
        </div>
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
                <strong className="text-slate-800 dark:text-slate-200">Edit Existing</strong> instead.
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

      {/* Caution Confirmation Modal when loading a saved plan while an active plan or unsaved edits exist */}
      {pendingLoadPlan && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="caution-load-saved-plan-title"
          onClick={() => !loadingSavedPlanId && setPendingLoadPlan(null)}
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
                <h3
                  id="caution-load-saved-plan-title"
                  className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight"
                >
                  Load &ldquo;{pendingLoadPlan.name}&rdquo;?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Please review before switching your Plan Builder workspace.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs sm:text-sm text-slate-700 dark:text-slate-300 space-y-2.5">
              {activeRecipientPlan && (
                <p>
                  <strong className="text-slate-900 dark:text-white">
                    {isCoach && assignTarget === 'client'
                      ? selectedClient?.display_name || selectedClient?.email || 'This client'
                      : 'You'}
                  </strong>{' '}
                  currently have an active plan (
                  <span className="font-mono font-semibold text-amber-900 dark:text-amber-200">
                    {activeRecipientPlan.split_type.replace(/_/g, ' ')} · Week of{' '}
                    {activeRecipientPlan.week_start}
                  </span>
                  ). Loading this saved plan switches Plan Builder into{' '}
                  <strong className="text-slate-900 dark:text-white">Create New</strong> mode. Your
                  current active plan and its workout logs stay safe until you click{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {isCoach && assignTarget === 'client' ? 'Assign Plan' : 'Save & Activate'}
                  </strong>
                  .
                </p>
              )}
              {isDirty && (
                <p className="text-amber-900 dark:text-amber-200 font-semibold">
                  You have unsaved edits in the current Plan Builder canvas that will be replaced in
                  the draft editor.
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={Boolean(loadingSavedPlanId)}
                onClick={() => setPendingLoadPlan(null)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs sm:text-sm transition-all"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(loadingSavedPlanId)}
                onClick={() => executeLoadSavedPlan(pendingLoadPlan)}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold text-xs sm:text-sm shadow-md shadow-amber-600/20 transition-all flex items-center justify-center gap-2"
              >
                <Download className="w-4 h-4" />
                {loadingSavedPlanId ? 'Loading...' : 'Yes, Load Saved Plan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Saved Plans Collection Drawer */}
      <SavedPlansDrawer
        isOpen={isSavedPlansDrawerOpen}
        onClose={() => setIsSavedPlansDrawerOpen(false)}
        savedPlans={savedPlans}
        count={savedPlansCount}
        limit={savedPlansLimit}
        loading={loadingSavedPlans}
        loadingPlanId={loadingSavedPlanId}
        deletingPlanId={deletingSavedPlanId}
        linkedSavedPlanId={linkedSavedPlan?.id ?? null}
        recipientLabel={recipientDisplayName}
        onLoadPlan={requestLoadSavedPlan}
        onDeletePlan={handleDeleteSavedPlan}
        onSaveCurrent={handleOpenSavePlanModal}
      />

      {/* Save Current Plan to Library Modal */}
      <SavePlanModal
        isOpen={isSavePlanModalOpen}
        onClose={() => setIsSavePlanModalOpen(false)}
        savedPlans={savedPlans}
        count={savedPlansCount}
        limit={savedPlansLimit}
        linkedSavedPlan={linkedSavedPlan}
        dayCount={days.length}
        exerciseCount={totalExercisesCount}
        splitLabel={SPLIT_OPTIONS.find((o) => o.value === splitType)?.label || splitType}
        onSaveNew={handleCreateSavedPlan}
        onUpdateExisting={handleUpdateSavedPlan}
        onOpenLibrary={() => setIsSavedPlansDrawerOpen(true)}
      />
    </div>
  )
}
