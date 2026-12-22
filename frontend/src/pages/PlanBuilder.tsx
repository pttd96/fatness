import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  BookmarkPlus,
  Calendar,
  Check,
  CheckCircle2,
  Dumbbell,
  Layers,
  Plus,
  Search,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { api } from '../lib/api'
import { PlanListCard } from '../components/PlanListCard'
import {
  PlanEditorView,
  type PlanEditorKind,
  type PlanEditorSubmitPayload,
} from '../components/PlanEditorView'
import {
  builderDaysToCreatePayload,
  builderDaysToSavedPlanExercises,
  builderDaysToUpdatePayload,
  computePlanProgress,
  getMondayOfCurrentWeek,
  mapTemplateDays,
  normalizeSplitType,
  planToBuilderDays,
  savedPlanToBuilderDays,
  SPLIT_TEMPLATES,
  type BuilderDay,
} from '../lib/planBuilder'
import { MOCK_EXERCISES } from '../lib/mockData'
import { useAuth } from '../hooks/useAuth'
import type {
  ClientLookupResponse,
  Exercise,
  SavedPlanSummary,
  SavedPlanWithExercises,
  SplitType,
  WeeklyPlanWithExercises,
} from '../types'

interface EditorSession {
  key: string
  kind: PlanEditorKind
  savedPlanId?: string | null
  activePlanId?: string | null
  initialName: string
  initialDescription: string | null
  initialSplitType: SplitType
  initialWeekStart: string
  initialSetActive: boolean
  initialDays: BuilderDay[]
  client?: ClientLookupResponse | null
}

type DeleteTarget =
  | { type: 'saved_inactive'; savedPlan: SavedPlanSummary }
  | { type: 'active_saved'; savedPlan: SavedPlanSummary; activePlan: WeeklyPlanWithExercises }
  | { type: 'active_unsaved'; activePlan: WeeklyPlanWithExercises }

function formatSplitTitle(splitType: string): string {
  return splitType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

export function PlanBuilder() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user, isCoach } = useAuth()

  const urlMode = searchParams.get('mode') // 'edit' | 'new' | null
  const urlClientId = isCoach ? searchParams.get('clientId') : null
  const urlRolledOver = searchParams.get('rolledOver') === '1'

  // Core Data State
  const [loading, setLoading] = useState(true)
  const [exercisesList, setExercisesList] = useState<Exercise[]>(MOCK_EXERCISES)
  const catalogRef = useRef<Exercise[]>(MOCK_EXERCISES)

  const [personalPlan, setPersonalPlan] = useState<WeeklyPlanWithExercises | null>(null)
  const [savedPlans, setSavedPlans] = useState<SavedPlanSummary[]>([])
  const [savedCount, setSavedCount] = useState(0)
  const [savedLimit, setSavedLimit] = useState<number>(isCoach ? 20 : 5)
  const [coachClients, setCoachClients] = useState<ClientLookupResponse[]>([])

  // Collapsible Plan Preview State
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({})
  const [savedDetailsCache, setSavedDetailsCache] = useState<Record<string, SavedPlanWithExercises>>(
    {}
  )
  const [loadingDetailIds, setLoadingDetailIds] = useState<Record<string, boolean>>({})

  // Focused Editor State (null = Plans List Hub View)
  const [editorSession, setEditorSession] = useState<EditorSession | null>(null)

  // Feedback & Action States
  const [saving, setSaving] = useState(false)
  const [rollingOver, setRollingOver] = useState(false)
  const [bannerNotice, setBannerNotice] = useState<string | null>(null)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)

  // Lightweight Hub Modals
  const [activatingPlan, setActivatingPlan] = useState<SavedPlanSummary | null>(null)
  const [activateWeekStart, setActivateWeekStart] = useState<string>(() => getMondayOfCurrentWeek())
  const [activating, setActivating] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [deleting, setDeleting] = useState(false)

  const [showQuickSaveModal, setShowQuickSaveModal] = useState(false)
  const [quickSaveName, setQuickSaveName] = useState('')
  const [quickSaveDesc, setQuickSaveDesc] = useState('')
  const [quickSaving, setQuickSaving] = useState(false)

  const [assigningPlan, setAssigningPlan] = useState<SavedPlanSummary | null>(null)
  const [assignClientId, setAssignClientId] = useState('')
  const [assignLookupEmail, setAssignLookupEmail] = useState('')
  const [assignSearching, setAssignSearching] = useState(false)
  const [assignError, setAssignError] = useState<string | null>(null)

  const showNotice = useCallback((msg: string) => {
    setBannerNotice(msg)
    setTimeout(() => {
      setBannerNotice((prev) => (prev === msg ? null : prev))
    }, 4500)
  }, [])

  const fetchHubData = useCallback(async () => {
    const [ownPlanResult, savedRespResult] = await Promise.allSettled([
      api.plans.getCurrent(),
      api.savedPlans.list(),
    ])

    const ownPlan = ownPlanResult.status === 'fulfilled' ? ownPlanResult.value : null
    setPersonalPlan(ownPlan)

    if (savedRespResult.status === 'fulfilled') {
      const resp = savedRespResult.value
      setSavedPlans(resp.items || [])
      setSavedCount(resp.count ?? (resp.items?.length || 0))
      setSavedLimit(resp.limit ?? (isCoach ? 20 : 5))
      return { ownPlan, savedItems: resp.items || [] }
    }

    return { ownPlan, savedItems: [] as SavedPlanSummary[] }
  }, [isCoach])

  // Initial Load & Deep-Link Handling
  useEffect(() => {
    let cancelled = false

    async function init() {
      setLoading(true)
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
          .catch((err) => console.error('Failed to load coach clients:', err))
      }

      const { ownPlan, savedItems } = await fetchHubData()
      if (cancelled) return

      // Deep-link: Coach editing or creating a Client's plan (/builder?clientId=...)
      if (isCoach && urlClientId) {
        try {
          const client = await api.coach.getClient(urlClientId)
          if (cancelled) return

          if (urlMode !== 'new' && client.active_plan) {
            const hydrated = planToBuilderDays(client.active_plan)
            setEditorSession({
              key: `coach-edit-${client.client_id}-${client.active_plan.id}`,
              kind: 'coach_edit_client',
              activePlanId: client.active_plan.id,
              initialName: '',
              initialDescription: null,
              initialSplitType: normalizeSplitType(client.active_plan.split_type),
              initialWeekStart: client.active_plan.week_start,
              initialSetActive: true,
              initialDays:
                hydrated.length > 0
                  ? hydrated
                  : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }],
              client,
            })
            if (urlRolledOver) {
              showNotice(
                `Plan rolled over to week of ${client.active_plan.week_start}! Adjust targets below and save.`
              )
            }
          } else {
            const chosenSplit = normalizeSplitType(client.split_type || 'push_pull_legs')
            setEditorSession({
              key: `coach-new-${client.client_id}-${Date.now()}`,
              kind: 'coach_create_client',
              initialName: '',
              initialDescription: null,
              initialSplitType: chosenSplit,
              initialWeekStart: getMondayOfCurrentWeek(),
              initialSetActive: true,
              initialDays:
                chosenSplit === 'custom'
                  ? []
                  : mapTemplateDays(SPLIT_TEMPLATES[chosenSplit] || [], catalog),
              client,
            })
          }
        } catch (err: any) {
          if (!cancelled) {
            setErrorBanner(err?.message || 'Failed to load client details.')
            setEditorSession(null)
          }
        }
      } else if (urlMode === 'edit' && ownPlan) {
        // Deep-link from Dashboard "Edit Plan"
        const matchedSaved = savedItems.find((sp) => sp.id === ownPlan.saved_plan_id) || null
        const hydrated = planToBuilderDays(ownPlan)
        setEditorSession({
          key: `personal-edit-${ownPlan.id}`,
          kind: matchedSaved ? 'edit_active_saved' : 'edit_active_unsaved',
          savedPlanId: matchedSaved?.id ?? null,
          activePlanId: ownPlan.id,
          initialName: matchedSaved?.name || formatSplitTitle(ownPlan.split_type),
          initialDescription: matchedSaved?.description ?? null,
          initialSplitType: normalizeSplitType(ownPlan.split_type),
          initialWeekStart: ownPlan.week_start,
          initialSetActive: true,
          initialDays:
            hydrated.length > 0 ? hydrated : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }],
        })
      } else if (urlMode === 'new') {
        // Deep-link from Dashboard "New Split" / "Build Your Workout Plan"
        const defaultSplit: SplitType = 'push_pull_legs'
        setEditorSession({
          key: `personal-new-${Date.now()}`,
          kind: 'create_personal',
          initialName: '',
          initialDescription: null,
          initialSplitType: defaultSplit,
          initialWeekStart: getMondayOfCurrentWeek(),
          initialSetActive: true,
          initialDays: mapTemplateDays(SPLIT_TEMPLATES[defaultSplit] || [], catalog),
        })
      } else {
        setEditorSession(null)
      }

      if (!cancelled) {
        setLoading(false)
      }
    }

    init()
    return () => {
      cancelled = true
    }
  }, [isCoach, urlClientId, urlMode, urlRolledOver, fetchHubData, showNotice])

  // Determine whether the active personal weekly plan matches one of the user's saved plans
  const activeLinkedSavedPlan = useMemo(() => {
    if (!personalPlan?.saved_plan_id) return null
    return savedPlans.find((sp) => sp.id === personalPlan.saved_plan_id) || null
  }, [personalPlan, savedPlans])

  const inactiveSavedPlans = useMemo(() => {
    if (!activeLinkedSavedPlan) return savedPlans
    return savedPlans.filter((sp) => sp.id !== activeLinkedSavedPlan.id)
  }, [savedPlans, activeLinkedSavedPlan])

  const activeDays = useMemo(() => planToBuilderDays(personalPlan), [personalPlan])
  const activeProgress = useMemo(() => computePlanProgress(personalPlan), [personalPlan])
  const canCreateMoreSaved = savedCount < savedLimit
  const quotaPercent = savedLimit > 0 ? Math.min(100, Math.round((savedCount / savedLimit) * 100)) : 100

  // Lazy-load full saved plan exercises when expanding an inactive saved plan card
  const ensureSavedPlanDetails = useCallback(
    async (planId: string): Promise<SavedPlanWithExercises | null> => {
      if (savedDetailsCache[planId]) {
        return savedDetailsCache[planId]
      }
      setLoadingDetailIds((prev) => ({ ...prev, [planId]: true }))
      try {
        const full = await api.savedPlans.get(planId)
        setSavedDetailsCache((prev) => ({ ...prev, [planId]: full }))
        return full
      } catch (err: any) {
        setErrorBanner(err?.message || 'Failed to load plan details.')
        return null
      } finally {
        setLoadingDetailIds((prev) => ({ ...prev, [planId]: false }))
      }
    },
    [savedDetailsCache]
  )

  const handleToggleExpand = async (key: string, savedPlanIdToFetch?: string) => {
    const willExpand = !expandedKeys[key]
    setExpandedKeys((prev) => ({ ...prev, [key]: willExpand }))
    if (willExpand && savedPlanIdToFetch && !savedDetailsCache[savedPlanIdToFetch]) {
      await ensureSavedPlanDetails(savedPlanIdToFetch)
    }
  }

  // Open Editor Flows
  const handleOpenCreatePersonal = () => {
    setErrorBanner(null)
    const defaultSplit: SplitType = 'push_pull_legs'
    setEditorSession({
      key: `create-personal-${Date.now()}`,
      kind: 'create_personal',
      initialName: '',
      initialDescription: null,
      initialSplitType: defaultSplit,
      initialWeekStart: getMondayOfCurrentWeek(),
      initialSetActive: !personalPlan,
      initialDays: mapTemplateDays(SPLIT_TEMPLATES[defaultSplit] || [], catalogRef.current),
    })
  }

  const handleOpenEditActive = () => {
    if (!personalPlan) return
    setErrorBanner(null)
    const hydrated = planToBuilderDays(personalPlan)
    setEditorSession({
      key: `edit-active-${personalPlan.id}-${Date.now()}`,
      kind: activeLinkedSavedPlan ? 'edit_active_saved' : 'edit_active_unsaved',
      savedPlanId: activeLinkedSavedPlan?.id ?? null,
      activePlanId: personalPlan.id,
      initialName: activeLinkedSavedPlan?.name || formatSplitTitle(personalPlan.split_type),
      initialDescription: activeLinkedSavedPlan?.description ?? null,
      initialSplitType: normalizeSplitType(personalPlan.split_type),
      initialWeekStart: personalPlan.week_start,
      initialSetActive: true,
      initialDays:
        hydrated.length > 0 ? hydrated : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }],
    })
  }

  const handleOpenEditSaved = async (summary: SavedPlanSummary) => {
    setErrorBanner(null)
    const full = await ensureSavedPlanDetails(summary.id)
    if (!full) return
    const hydrated = savedPlanToBuilderDays(full)
    setEditorSession({
      key: `edit-saved-${full.id}-${Date.now()}`,
      kind: 'edit_saved',
      savedPlanId: full.id,
      initialName: full.name,
      initialDescription: full.description,
      initialSplitType: normalizeSplitType(full.split_type),
      initialWeekStart: getMondayOfCurrentWeek(),
      initialSetActive: false,
      initialDays:
        hydrated.length > 0 ? hydrated : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }],
    })
  }

  const handleCloseEditor = () => {
    if (
      editorSession?.kind === 'coach_edit_client' ||
      editorSession?.kind === 'coach_create_client'
    ) {
      const clientEmail = editorSession.client?.email
      navigate(clientEmail ? `/coach?email=${encodeURIComponent(clientEmail)}` : '/coach')
      return
    }
    setEditorSession(null)
    setErrorBanner(null)
    if (urlMode || urlClientId) {
      setSearchParams({}, { replace: true })
    }
  }

  // Editor Submit Handler (Unified for all 6 editor kinds)
  const handleEditorSubmit = async (payload: PlanEditorSubmitPayload) => {
    if (!editorSession) return
    setSaving(true)
    setErrorBanner(null)

    try {
      if (editorSession.kind === 'coach_edit_client' && editorSession.client && editorSession.activePlanId) {
        await api.coach.updatePlan(editorSession.client.client_id, editorSession.activePlanId, {
          week_start: payload.weekStart,
          split_type: payload.splitType,
          exercises: builderDaysToUpdatePayload(payload.days),
        })
        const nextUrl = editorSession.client.email
          ? `/coach?email=${encodeURIComponent(editorSession.client.email)}`
          : '/coach'
        navigate(nextUrl)
        return
      }

      if (editorSession.kind === 'coach_create_client' && editorSession.client) {
        await api.coach.createOrUpdatePlan(editorSession.client.client_id, {
          week_start: payload.weekStart,
          split_type: payload.splitType,
          exercises: builderDaysToCreatePayload(payload.days),
        })
        const nextUrl = editorSession.client.email
          ? `/coach?email=${encodeURIComponent(editorSession.client.email)}`
          : '/coach'
        navigate(nextUrl)
        return
      }

      if (editorSession.kind === 'create_personal') {
        let createdSavedId: string | null = null
        if (canCreateMoreSaved) {
          const created = await api.savedPlans.create({
            name: payload.name,
            description: payload.description,
            split_type: payload.splitType,
            exercises: builderDaysToSavedPlanExercises(payload.days),
          })
          createdSavedId = created.id
          setSavedDetailsCache((prev) => ({ ...prev, [created.id]: created }))
        }

        if (payload.setActive) {
          await api.plans.create({
            week_start: payload.weekStart,
            split_type: payload.splitType,
            saved_plan_id: createdSavedId,
            exercises: builderDaysToCreatePayload(payload.days),
          })
        }

        await fetchHubData()
        setEditorSession(null)
        setSearchParams({}, { replace: true })
        showNotice(
          payload.setActive
            ? createdSavedId
              ? `Saved "${payload.name}" and activated for week of ${payload.weekStart}!`
              : `Activated plan for week of ${payload.weekStart} (Not Saved — collection limit reached).`
            : `Saved "${payload.name}" to your plans!`
        )
        return
      }

      if (editorSession.kind === 'edit_saved' && editorSession.savedPlanId) {
        const updated = await api.savedPlans.update(editorSession.savedPlanId, {
          name: payload.name,
          description: payload.description,
          split_type: payload.splitType,
          exercises: builderDaysToSavedPlanExercises(payload.days),
        })
        setSavedDetailsCache((prev) => ({ ...prev, [updated.id]: updated }))

        if (payload.setActive) {
          await api.plans.create({
            week_start: payload.weekStart,
            split_type: payload.splitType,
            saved_plan_id: updated.id,
            exercises: builderDaysToCreatePayload(payload.days),
          })
        }

        await fetchHubData()
        setEditorSession(null)
        setSearchParams({}, { replace: true })
        showNotice(
          payload.setActive
            ? `Updated "${updated.name}" and set active for week of ${payload.weekStart}!`
            : `Updated "${updated.name}"!`
        )
        return
      }

      if (
        editorSession.kind === 'edit_active_saved' &&
        editorSession.activePlanId &&
        editorSession.savedPlanId
      ) {
        // Sync both: log-preserving PUT on active weekly plan + PUT on saved plan template
        const [_, updatedSaved] = await Promise.all([
          api.plans.update(editorSession.activePlanId, {
            week_start: payload.weekStart,
            split_type: payload.splitType,
            saved_plan_id: editorSession.savedPlanId,
            exercises: builderDaysToUpdatePayload(payload.days),
          }),
          api.savedPlans.update(editorSession.savedPlanId, {
            name: payload.name,
            description: payload.description,
            split_type: payload.splitType,
            exercises: builderDaysToSavedPlanExercises(payload.days),
          }),
        ])
        setSavedDetailsCache((prev) => ({ ...prev, [updatedSaved.id]: updatedSaved }))
        await fetchHubData()
        setEditorSession(null)
        setSearchParams({}, { replace: true })
        showNotice(`Saved changes to "${updatedSaved.name}" (active week & saved plan synced).`)
        return
      }

      if (editorSession.kind === 'edit_active_unsaved' && editorSession.activePlanId) {
        let linkedSavedId: string | undefined = undefined
        if (payload.saveCopyToLibrary) {
          const created = await api.savedPlans.create({
            name: payload.name,
            description: payload.description,
            split_type: payload.splitType,
            exercises: builderDaysToSavedPlanExercises(payload.days),
          })
          linkedSavedId = created.id
          setSavedDetailsCache((prev) => ({ ...prev, [created.id]: created }))
        }

        await api.plans.update(editorSession.activePlanId, {
          week_start: payload.weekStart,
          split_type: payload.splitType,
          ...(linkedSavedId ? { saved_plan_id: linkedSavedId } : {}),
          exercises: builderDaysToUpdatePayload(payload.days),
        })

        await fetchHubData()
        setEditorSession(null)
        setSearchParams({}, { replace: true })
        showNotice(
          linkedSavedId
            ? `Updated active plan and saved "${payload.name}" to your collection!`
            : 'Saved changes to your active plan!'
        )
      }
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to save plan.')
    } finally {
      setSaving(false)
    }
  }

  // Roll Over Active Plan (Personal or Client)
  const handleRolloverPersonal = async () => {
    setRollingOver(true)
    setErrorBanner(null)
    try {
      const rolled = await api.plans.rollover()
      setPersonalPlan(rolled)
      if (editorSession && (editorSession.kind === 'edit_active_saved' || editorSession.kind === 'edit_active_unsaved')) {
        const hydrated = planToBuilderDays(rolled)
        setEditorSession({
          ...editorSession,
          key: `rolled-${rolled.id}-${Date.now()}`,
          activePlanId: rolled.id,
          initialWeekStart: rolled.week_start,
          initialDays: hydrated,
        })
      }
      showNotice(`Plan rolled over to week of ${rolled.week_start}!`)
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to roll over plan.')
    } finally {
      setRollingOver(false)
    }
  }

  const handleRolloverCoachClient = async () => {
    if (!editorSession?.client) return
    setRollingOver(true)
    setErrorBanner(null)
    try {
      const rolled = await api.coach.rolloverPlan(editorSession.client.client_id)
      const hydrated = planToBuilderDays(rolled)
      setEditorSession({
        ...editorSession,
        key: `coach-rolled-${rolled.id}-${Date.now()}`,
        activePlanId: rolled.id,
        initialWeekStart: rolled.week_start,
        initialDays: hydrated,
        client: { ...editorSession.client, active_plan: rolled },
      })
      showNotice(`Plan rolled over to week of ${rolled.week_start}!`)
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to roll over client plan.')
    } finally {
      setRollingOver(false)
    }
  }

  // Hub Action: Set Inactive Saved Plan as Active
  const handleConfirmActivateSavedPlan = async () => {
    if (!activatingPlan) return
    setActivating(true)
    setErrorBanner(null)
    try {
      const full = await ensureSavedPlanDetails(activatingPlan.id)
      if (!full) return
      const days = savedPlanToBuilderDays(full)
      await api.plans.create({
        week_start: activateWeekStart,
        split_type: normalizeSplitType(full.split_type),
        saved_plan_id: full.id,
        exercises: builderDaysToCreatePayload(days),
      })
      await fetchHubData()
      setActivatingPlan(null)
      showNotice(`"${full.name}" is now your Active Plan for week of ${activateWeekStart}!`)
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to activate saved plan.')
    } finally {
      setActivating(false)
    }
  }

  // Hub Action: Delete Plan (with strong Active plan safeguards)
  const handleConfirmDelete = async (mode: 'saved_only' | 'active_only' | 'both') => {
    if (!deleteTarget) return
    setDeleting(true)
    setErrorBanner(null)
    try {
      if (deleteTarget.type === 'saved_inactive') {
        await api.savedPlans.delete(deleteTarget.savedPlan.id)
        setSavedDetailsCache((prev) => {
          const next = { ...prev }
          delete next[deleteTarget.savedPlan.id]
          return next
        })
        showNotice(`Deleted "${deleteTarget.savedPlan.name}".`)
      } else if (deleteTarget.type === 'active_unsaved') {
        await api.plans.delete(deleteTarget.activePlan.id)
        showNotice('Deleted active weekly plan.')
      } else if (deleteTarget.type === 'active_saved') {
        if (mode === 'saved_only') {
          await api.savedPlans.delete(deleteTarget.savedPlan.id)
          setSavedDetailsCache((prev) => {
            const next = { ...prev }
            delete next[deleteTarget.savedPlan.id]
            return next
          })
          showNotice(
            `Removed "${deleteTarget.savedPlan.name}" from saved plans. Your active week remains intact as Not Saved.`
          )
        } else {
          await api.savedPlans.delete(deleteTarget.savedPlan.id)
          await api.plans.delete(deleteTarget.activePlan.id)
          setSavedDetailsCache((prev) => {
            const next = { ...prev }
            delete next[deleteTarget.savedPlan.id]
            return next
          })
          showNotice(`Deleted "${deleteTarget.savedPlan.name}" and its active week.`)
        }
      }
      await fetchHubData()
      setDeleteTarget(null)
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to delete plan.')
    } finally {
      setDeleting(false)
    }
  }

  // Hub Action: Quick Save a "Not Saved" Active Plan into Collection
  const handleOpenQuickSave = () => {
    if (!personalPlan) return
    setQuickSaveName(formatSplitTitle(personalPlan.split_type))
    setQuickSaveDesc('')
    setShowQuickSaveModal(true)
  }

  const handleSubmitQuickSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!personalPlan || !quickSaveName.trim()) return
    setQuickSaving(true)
    setErrorBanner(null)
    try {
      const days = planToBuilderDays(personalPlan)
      const created = await api.savedPlans.create({
        name: quickSaveName.trim(),
        description: quickSaveDesc.trim() || null,
        split_type: normalizeSplitType(personalPlan.split_type),
        exercises: builderDaysToSavedPlanExercises(days),
      })
      // Link active plan to newly created saved plan without wiping workout logs
      await api.plans.update(personalPlan.id, {
        week_start: personalPlan.week_start,
        split_type: personalPlan.split_type,
        saved_plan_id: created.id,
        exercises: builderDaysToUpdatePayload(days),
      })
      setSavedDetailsCache((prev) => ({ ...prev, [created.id]: created }))
      await fetchHubData()
      setShowQuickSaveModal(false)
      showNotice(`Saved "${created.name}" to your collection!`)
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to save plan to your collection.')
    } finally {
      setQuickSaving(false)
    }
  }

  // Coach Hub Action: Assign Saved Plan to a Client
  const handleStartAssignToClient = async (client: ClientLookupResponse) => {
    if (!assigningPlan) return
    const full = await ensureSavedPlanDetails(assigningPlan.id)
    if (!full) return
    const hydrated = savedPlanToBuilderDays(full)
    setAssigningPlan(null)
    setAssignClientId('')
    setAssignLookupEmail('')
    setAssignError(null)
    setEditorSession({
      key: `coach-assign-${client.client_id}-${full.id}-${Date.now()}`,
      kind: 'coach_create_client',
      initialName: full.name,
      initialDescription: full.description,
      initialSplitType: normalizeSplitType(full.split_type),
      initialWeekStart: getMondayOfCurrentWeek(),
      initialSetActive: true,
      initialDays:
        hydrated.length > 0 ? hydrated : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }],
      client,
    })
  }

  const handleAssignLookupByEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    const email = assignLookupEmail.trim()
    if (!email) return
    setAssignSearching(true)
    setAssignError(null)
    try {
      const found = await api.coach.lookupClient(email)
      await handleStartAssignToClient(found)
    } catch (err: any) {
      setAssignError(err?.message || 'Client not found.')
    } finally {
      setAssignSearching(false)
    }
  }

  const handleShareClick = (planTitle: string) => {
    showNotice(`Sharing "${planTitle}" is coming soon!`)
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto py-24 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mr-3" />
        Loading Plan Builder...
      </div>
    )
  }

  // Focused Full-Page Editor View
  if (editorSession) {
    const isClientEditor =
      editorSession.kind === 'coach_edit_client' || editorSession.kind === 'coach_create_client'

    return (
      <PlanEditorView
        key={editorSession.key}
        kind={editorSession.kind}
        exercisesList={exercisesList}
        initialName={editorSession.initialName}
        initialDescription={editorSession.initialDescription}
        initialSplitType={editorSession.initialSplitType}
        initialWeekStart={editorSession.initialWeekStart}
        initialSetActive={editorSession.initialSetActive}
        initialDays={editorSession.initialDays}
        existingActivePlan={isClientEditor ? editorSession.client?.active_plan ?? null : personalPlan}
        client={editorSession.client}
        savedPlans={savedPlans}
        canCreateMoreSavedPlans={canCreateMoreSaved}
        savedCount={savedCount}
        savedLimit={savedLimit}
        backLabel={isClientEditor ? 'Back to Clients' : 'Back to My Plans'}
        saving={saving}
        rollingOver={rollingOver}
        errorBanner={errorBanner}
        onBack={handleCloseEditor}
        onSubmit={handleEditorSubmit}
        onRollover={isClientEditor ? handleRolloverCoachClient : handleRolloverPersonal}
        onLoadSavedTemplateForClient={async (planId) => {
          const full = await ensureSavedPlanDetails(planId)
          if (!full) return null
          return {
            splitType: normalizeSplitType(full.split_type),
            days: savedPlanToBuilderDays(full),
            name: full.name,
          }
        }}
      />
    )
  }

  // Default Hub View: Collapsible Plans List
  const totalVisiblePlans = (personalPlan ? 1 : 0) + inactiveSavedPlans.length
  const quotaBarColor =
    savedCount >= savedLimit
      ? 'bg-rose-500'
      : quotaPercent >= 80
      ? 'bg-amber-500'
      : 'bg-emerald-500'

  const activeAssignedBy =
    personalPlan &&
    !activeLinkedSavedPlan &&
    personalPlan.created_by &&
    personalPlan.created_by !== user?.email
      ? personalPlan.created_by
      : null

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-20">
      {/* Header */}
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Layers className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
            Plan Builder
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Manage your active weekly training plan and reusable saved plans. Click any plan to
            preview its schedule.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap sm:flex-nowrap">
          {/* Quota Meter Pill */}
          <div className="px-3.5 py-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs min-w-[148px] space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-slate-500 dark:text-slate-400">Saved Plans</span>
              <span
                className={`font-mono font-extrabold ${
                  savedCount >= savedLimit
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-800 dark:text-slate-100'
                }`}
              >
                {savedCount} / {savedLimit}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${quotaBarColor}`}
                style={{ width: `${quotaPercent}%` }}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenCreatePersonal}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm shadow-md shadow-emerald-600/20 transition-all flex-shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            Create Plan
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

      {/* Unified Collapsible Plans List */}
      {totalVisiblePlans === 0 ? (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 sm:p-14 text-center space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl mx-auto bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
            <Dumbbell className="w-7 h-7" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              No workout plans yet
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              Create your first training routine from scratch or a split template. You can keep up
              to <strong>{savedLimit}</strong> saved plans in your collection and set 1 plan as
              Active for the week.
            </p>
          </div>
          <button
            type="button"
            onClick={handleOpenCreatePersonal}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
          >
            <Plus className="w-4 h-4 stroke-[3]" />
            Create Your First Plan
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* 1. Pinned Active Weekly Plan (1 max per user) */}
          {personalPlan && (
            <PlanListCard
              title={activeLinkedSavedPlan?.name || formatSplitTitle(personalPlan.split_type)}
              description={activeLinkedSavedPlan?.description ?? null}
              splitType={personalPlan.split_type}
              isActive={true}
              isNotSaved={!activeLinkedSavedPlan}
              effectiveDate={personalPlan.week_start}
              planStatus={personalPlan.status}
              assignedBy={activeAssignedBy}
              dayCount={activeDays.length}
              exerciseCount={personalPlan.exercises.length}
              loggedCount={activeProgress.logged}
              isExpanded={Boolean(expandedKeys[`active-${personalPlan.id}`])}
              days={activeDays}
              isCoach={isCoach}
              canSaveMore={canCreateMoreSaved}
              rollingOver={rollingOver}
              onToggleExpand={() => handleToggleExpand(`active-${personalPlan.id}`)}
              onShare={() =>
                handleShareClick(
                  activeLinkedSavedPlan?.name || formatSplitTitle(personalPlan.split_type)
                )
              }
              onEdit={handleOpenEditActive}
              onDelete={() =>
                setDeleteTarget(
                  activeLinkedSavedPlan
                    ? {
                        type: 'active_saved',
                        savedPlan: activeLinkedSavedPlan,
                        activePlan: personalPlan,
                      }
                    : { type: 'active_unsaved', activePlan: personalPlan }
                )
              }
              onQuickSave={!activeLinkedSavedPlan ? handleOpenQuickSave : undefined}
              onRollover={handleRolloverPersonal}
              onAssignToClient={
                isCoach && activeLinkedSavedPlan
                  ? () => {
                      setAssignError(null)
                      setAssignClientId('')
                      setAssignLookupEmail('')
                      setAssigningPlan(activeLinkedSavedPlan)
                    }
                  : undefined
              }
            />
          )}

          {/* 2. Inactive Saved Plans */}
          {inactiveSavedPlans.map((sp) => {
            const detail = savedDetailsCache[sp.id]
            const key = `saved-${sp.id}`
            return (
              <PlanListCard
                key={sp.id}
                title={sp.name}
                description={sp.description}
                splitType={sp.split_type}
                isActive={false}
                isNotSaved={false}
                dayCount={sp.day_count}
                exerciseCount={sp.exercise_count}
                updatedAt={sp.updated_at}
                isExpanded={Boolean(expandedKeys[key])}
                loadingDetails={Boolean(loadingDetailIds[sp.id])}
                days={detail ? savedPlanToBuilderDays(detail) : null}
                isCoach={isCoach}
                onToggleExpand={() => handleToggleExpand(key, sp.id)}
                onShare={() => handleShareClick(sp.name)}
                onEdit={() => handleOpenEditSaved(sp)}
                onDelete={() => setDeleteTarget({ type: 'saved_inactive', savedPlan: sp })}
                onSetActive={() => {
                  setActivateWeekStart(getMondayOfCurrentWeek())
                  setActivatingPlan(sp)
                }}
                onAssignToClient={
                  isCoach
                    ? () => {
                        setAssignError(null)
                        setAssignClientId('')
                        setAssignLookupEmail('')
                        setAssigningPlan(sp)
                      }
                    : undefined
                }
              />
            )
          })}
        </div>
      )}

      {/* Modal 1: Set Saved Plan as Active (with Effective Date & Active Plan Caution) */}
      {activatingPlan && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !activating && setActivatingPlan(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                  <Zap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    Set Plan as Active
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Activate &ldquo;{activatingPlan.name}&rdquo; for your training week.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={activating}
                onClick={() => setActivatingPlan(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                Effective Date (Week Starting)
              </label>
              <input
                type="date"
                value={activateWeekStart}
                onChange={(e) => setActivateWeekStart(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
              />
            </div>

            {personalPlan && (
              <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
                <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  Caution: Active Plan Replacement
                </p>
                <p>
                  You currently have an active plan (Effective: {personalPlan.week_start}).
                  Activating this plan will replace your active routine for{' '}
                  <strong>{activateWeekStart}</strong>.
                  {!activeLinkedSavedPlan &&
                    ' Your current active plan is Not Saved — save a copy first if you want to keep it.'}
                </p>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={activating}
                onClick={() => setActivatingPlan(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={activating}
                onClick={handleConfirmActivateSavedPlan}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-md shadow-emerald-600/20"
              >
                <Check className="w-4 h-4" />
                {activating ? 'Activating...' : 'Activate Plan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Delete Confirmation (with strong Active Plan protection) */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !deleting && setDeleteTarget(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5"
          >
            <div className="flex items-start gap-3.5">
              <div className="p-2.5 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 flex-shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                  {deleteTarget.type === 'saved_inactive'
                    ? `Delete "${deleteTarget.savedPlan.name}"?`
                    : deleteTarget.type === 'active_saved'
                    ? `Delete Active Plan "${deleteTarget.savedPlan.name}"?`
                    : 'Delete Active Weekly Plan?'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {deleteTarget.type === 'saved_inactive'
                    ? 'This removes the plan from your saved collection. Your active weekly plan will not be affected.'
                    : deleteTarget.type === 'active_saved'
                    ? `This plan is currently Active for week of ${deleteTarget.activePlan.week_start}. Choose whether to remove only the saved copy or delete both.`
                    : `This removes your active plan for week of ${deleteTarget.activePlan.week_start} along with its logged workouts for that week.`}
                </p>
              </div>
            </div>

            {deleteTarget.type !== 'saved_inactive' && (
              <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>
                  Deleting an active weekly plan permanently removes any workout logs recorded for
                  that week.
                </span>
              </div>
            )}

            <div className="flex flex-col gap-2 pt-1">
              {deleteTarget.type === 'active_saved' ? (
                <>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => handleConfirmDelete('saved_only')}
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-white text-xs font-bold transition-colors"
                  >
                    {deleting
                      ? 'Removing...'
                      : 'Remove from Saved Only (Keep Active Week & Logs)'}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => handleConfirmDelete('both')}
                    className="w-full px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition-colors"
                  >
                    {deleting ? 'Deleting...' : 'Delete Saved Plan & Active Week'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() =>
                    handleConfirmDelete(
                      deleteTarget.type === 'saved_inactive' ? 'saved_only' : 'active_only'
                    )
                  }
                  className="w-full px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition-colors"
                >
                  {deleting ? 'Deleting...' : 'Yes, Delete Plan'}
                </button>
              )}

              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="w-full px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Quick Save "Not Saved" Active Plan into Collection */}
      {showQuickSaveModal && personalPlan && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => !quickSaving && setShowQuickSaveModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                  <BookmarkPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    Save to My Plans
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Saves a reusable copy ({savedCount}/{savedLimit} used) and keeps your workout
                    logs intact.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={quickSaving}
                onClick={() => setShowQuickSaveModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitQuickSave} className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                  Plan Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={quickSaveName}
                  onChange={(e) => setQuickSaveName(e.target.value)}
                  placeholder="e.g. Coach PPL — My Version"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  maxLength={500}
                  value={quickSaveDesc}
                  onChange={(e) => setQuickSaveDesc(e.target.value)}
                  placeholder="Optional description..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  disabled={quickSaving}
                  onClick={() => setShowQuickSaveModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={quickSaving || !canCreateMoreSaved}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-md shadow-emerald-600/20"
                >
                  <Check className="w-4 h-4" />
                  {quickSaving ? 'Saving...' : 'Save Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 4: Coach Assign Saved Plan to Client */}
      {isCoach && assigningPlan && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setAssigningPlan(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                    Assign to Client
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Pre-load &ldquo;{assigningPlan.name}&rdquo; for a client to customize &amp;
                    assign.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAssigningPlan(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {coachClients.length > 0 && (
              <div className="space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Select from Client Roster
                </label>
                <div className="flex gap-2">
                  <select
                    value={assignClientId}
                    onChange={(e) => setAssignClientId(e.target.value)}
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
                  >
                    <option value="">-- Choose client --</option>
                    {coachClients.map((c) => (
                      <option key={c.client_id} value={c.client_id}>
                        {c.display_name ? `${c.display_name} (${c.email})` : c.email}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!assignClientId}
                    onClick={async () => {
                      const chosen = coachClients.find((c) => c.client_id === assignClientId)
                      if (chosen) await handleStartAssignToClient(chosen)
                    }}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold"
                  >
                    Continue
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleAssignLookupByEmail} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Or Lookup Client by Email
              </label>
              <div className="flex gap-2">
                <input
                  type="email"
                  value={assignLookupEmail}
                  onChange={(e) => setAssignLookupEmail(e.target.value)}
                  placeholder="client@example.com"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
                />
                <button
                  type="submit"
                  disabled={assignSearching || !assignLookupEmail.trim()}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold"
                >
                  <Search className="w-3.5 h-3.5" />
                  {assignSearching ? '...' : 'Find'}
                </button>
              </div>
            </form>

            {assignError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {assignError}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
