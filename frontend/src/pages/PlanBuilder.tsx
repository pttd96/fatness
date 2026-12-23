import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Dumbbell,
  Layers,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { api } from '../lib/api'
import { AiPlanStudio } from '../components/AiPlanStudio'
import { PlanListCard } from '../components/PlanListCard'
import {
  PlanEditorView,
  type PlanEditorKind,
  type PlanEditorSubmitPayload,
} from '../components/PlanEditorView'
import { SharePlanModal } from '../components/SharePlanModal'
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
} from '../lib/planBuilder'
import { MOCK_EXERCISES } from '../lib/mockData'
import { useAuth } from '../hooks/useAuth'
import type {
  AiStatusResponse,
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
  initialDays: ReturnType<typeof planToBuilderDays>
  client?: ClientLookupResponse | null
}

type DeleteTarget =
  | { type: 'saved_inactive'; savedPlan: SavedPlanSummary }
  | { type: 'active_saved'; savedPlan: SavedPlanSummary; activePlan: WeeklyPlanWithExercises }
  | { type: 'active_legacy'; activePlan: WeeklyPlanWithExercises }

function formatSplitTitle(splitType: string): string {
  return splitType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function getCreatorInfo(
  createdBy: string | null | undefined,
  createdByName: string | null | undefined,
  currentUserEmail: string | null | undefined
): { label: string; isOwn: boolean } {
  const normalizedCreator = createdBy?.trim().toLowerCase()
  const normalizedUser = currentUserEmail?.trim().toLowerCase()

  if (!normalizedCreator || (normalizedUser && normalizedCreator === normalizedUser)) {
    return { label: 'By You', isOwn: true }
  }

  const displayName =
    createdByName?.trim() || createdBy!.trim().split('@')[0] || createdBy!.trim()
  return { label: `From ${displayName}`, isOwn: false }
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
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null)
  const [aiStudioOpen, setAiStudioOpen] = useState(false)
  const [aiInitialClientId, setAiInitialClientId] = useState<string | null>(null)

  // Feedback & Action States
  const [saving, setSaving] = useState(false)
  const [rollingOver, setRollingOver] = useState(false)
  const [bannerNotice, setBannerNotice] = useState<string | null>(null)
  const [errorBanner, setErrorBanner] = useState<string | null>(null)

  // Hub Modals
  const [sharingPlan, setSharingPlan] = useState<SavedPlanSummary | null>(null)

  const [activatingPlan, setActivatingPlan] = useState<SavedPlanSummary | null>(null)
  const [activateWeekStart, setActivateWeekStart] = useState<string>(() => getMondayOfCurrentWeek())
  const [activating, setActivating] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [deleting, setDeleting] = useState(false)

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

      const [{ ownPlan, savedItems }, aiStatusRes] = await Promise.all([
        fetchHubData(),
        user ? api.ai.status().catch(() => null) : Promise.resolve(null),
      ])
      if (cancelled) return
      setAiStatus(aiStatusRes)

      // Deep-link: AI Weekly Plan Builder (/builder?mode=ai[&clientId=...])
      if (urlMode === 'ai') {
        if (aiStatusRes?.feature_enabled && aiStatusRes?.has_access) {
          setEditorSession(null)
          setAiInitialClientId(isCoach && urlClientId ? urlClientId : null)
          setAiStudioOpen(true)
        } else {
          setAiStudioOpen(false)
          setEditorSession(null)
          setErrorBanner(
            aiStatusRes && !aiStatusRes.feature_enabled
              ? 'AI Plan Builder is currently disabled.'
              : 'AI Plan Builder is restricted to VIP and Admin users.'
          )
        }
      } else if (isCoach && urlClientId) {
        // Deep-link: Coach editing or sending a new plan to a Client (/builder?clientId=...)
        setAiStudioOpen(false)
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
              initialName: formatSplitTitle(chosenSplit),
              initialDescription: null,
              initialSplitType: chosenSplit,
              initialWeekStart: getMondayOfCurrentWeek(),
              initialSetActive: false,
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
          kind: 'edit_active_saved',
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
  }, [isCoach, user, urlClientId, urlMode, urlRolledOver, fetchHubData, showNotice])

  // Match the active weekly plan to its saved_plans entry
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
    if (!canCreateMoreSaved) {
      setErrorBanner(
        `Saved plan limit reached (${savedCount}/${savedLimit}). Delete an existing plan before creating a new one.`
      )
      return
    }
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
      kind: 'edit_active_saved',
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

  // Unified Editor Submit Handler
  const handleEditorSubmit = async (payload: PlanEditorSubmitPayload) => {
    if (!editorSession) return
    setSaving(true)
    setErrorBanner(null)

    try {
      if (
        editorSession.kind === 'coach_edit_client' &&
        editorSession.client &&
        editorSession.activePlanId
      ) {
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
          name: payload.name,
          description: payload.description,
          exercises: builderDaysToCreatePayload(payload.days),
        })
        const nextUrl = editorSession.client.email
          ? `/coach?email=${encodeURIComponent(editorSession.client.email)}`
          : '/coach'
        navigate(nextUrl)
        return
      }

      if (editorSession.kind === 'create_personal') {
        const created = await api.savedPlans.create({
          name: payload.name,
          description: payload.description,
          split_type: payload.splitType,
          exercises: builderDaysToSavedPlanExercises(payload.days),
        })
        setSavedDetailsCache((prev) => ({ ...prev, [created.id]: created }))

        if (payload.setActive) {
          await api.plans.create({
            week_start: payload.weekStart,
            split_type: payload.splitType,
            saved_plan_id: created.id,
            exercises: builderDaysToCreatePayload(payload.days),
          })
        }

        await fetchHubData()
        setEditorSession(null)
        setSearchParams({}, { replace: true })
        showNotice(
          payload.setActive
            ? `Saved "${created.name}" and activated for week of ${payload.weekStart}!`
            : `Saved "${created.name}" to your plans!`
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

      if (editorSession.kind === 'edit_active_saved' && editorSession.activePlanId) {
        if (editorSession.savedPlanId) {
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
          showNotice(`Saved changes to "${updatedSaved.name}" (active week & saved plan synced).`)
        } else {
          // Fallback if a legacy active plan hasn't been backfilled yet
          const created = await api.savedPlans.create({
            name: payload.name,
            description: payload.description,
            split_type: payload.splitType,
            exercises: builderDaysToSavedPlanExercises(payload.days),
          })
          await api.plans.update(editorSession.activePlanId, {
            week_start: payload.weekStart,
            split_type: payload.splitType,
            saved_plan_id: created.id,
            exercises: builderDaysToUpdatePayload(payload.days),
          })
          setSavedDetailsCache((prev) => ({ ...prev, [created.id]: created }))
          showNotice(`Saved changes to "${created.name}".`)
        }

        await fetchHubData()
        setEditorSession(null)
        setSearchParams({}, { replace: true })
      }
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to save plan.')
    } finally {
      setSaving(false)
    }
  }

  // Share Plan Handler
  const handleShareSavedPlan = async (planId: string, recipientEmail: string) => {
    const resp = await api.savedPlans.share(planId, { recipient_email: recipientEmail })
    showNotice(
      `Shared "${resp.plan_name}" with ${resp.recipient_name || resp.recipient_email}!`
    )
  }

  // Roll Over Active Plan (Personal or Client)
  const handleRolloverPersonal = async () => {
    setRollingOver(true)
    setErrorBanner(null)
    try {
      const rolled = await api.plans.rollover()
      setPersonalPlan(rolled)
      if (editorSession && editorSession.kind === 'edit_active_saved') {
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

  // Hub Action: Delete Plan
  const handleConfirmDelete = async () => {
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
      } else if (deleteTarget.type === 'active_legacy') {
        await api.plans.delete(deleteTarget.activePlan.id)
        showNotice('Deleted active weekly plan.')
      } else if (deleteTarget.type === 'active_saved') {
        // Backend atomically removes both the saved plan and its linked active/current weekly plan
        await api.savedPlans.delete(deleteTarget.savedPlan.id)
        setSavedDetailsCache((prev) => {
          const next = { ...prev }
          delete next[deleteTarget.savedPlan.id]
          return next
        })
        showNotice(`Deleted "${deleteTarget.savedPlan.name}" and cleared your active week.`)
      }
      await fetchHubData()
      setDeleteTarget(null)
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to delete plan.')
    } finally {
      setDeleting(false)
    }
  }

  // Coach Hub Action: Assign Saved Plan to a Client (delivers to client's Saved Plans)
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
      initialSetActive: false,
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

  const handleOpenAiStudio = (clientId: string | null = null) => {
    setErrorBanner(null)
    setEditorSession(null)
    setAiInitialClientId(clientId)
    setAiStudioOpen(true)
  }

  const handleCloseAiStudio = () => {
    setAiStudioOpen(false)
    setAiInitialClientId(null)
    if (urlMode === 'ai' || urlClientId) {
      setSearchParams({}, { replace: true })
    }
  }

  const handleOpenAiSavedInEditor = (saved: SavedPlanWithExercises) => {
    setSavedDetailsCache((prev) => ({ ...prev, [saved.id]: saved }))
    setAiStudioOpen(false)
    setAiInitialClientId(null)
    if (urlMode === 'ai' || urlClientId) {
      setSearchParams({}, { replace: true })
    }
    const hydrated = savedPlanToBuilderDays(saved)
    setEditorSession({
      key: `edit-saved-${saved.id}-${Date.now()}`,
      kind: 'edit_saved',
      savedPlanId: saved.id,
      initialName: saved.name,
      initialDescription: saved.description,
      initialSplitType: normalizeSplitType(saved.split_type),
      initialWeekStart: getMondayOfCurrentWeek(),
      initialSetActive: false,
      initialDays:
        hydrated.length > 0 ? hydrated : [{ dayIndex: 1, dayLabel: 'Day 1', exercises: [] }],
    })
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto py-24 flex items-center justify-center text-slate-500 dark:text-slate-400">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mr-3" />
        Loading plans...
      </div>
    )
  }

  // Focused AI Weekly Plan Builder Workspace
  if (aiStudioOpen && aiStatus?.feature_enabled && aiStatus?.has_access) {
    return (
      <AiPlanStudio
        initialStatus={aiStatus}
        isCoach={isCoach}
        coachClients={coachClients}
        initialClientId={aiInitialClientId}
        canCreateMoreSavedPlans={canCreateMoreSaved}
        savedCount={savedCount}
        savedLimit={savedLimit}
        onBack={handleCloseAiStudio}
        onSavedPlanCreated={async (created) => {
          setSavedDetailsCache((prev) => ({ ...prev, [created.id]: created }))
          await fetchHubData()
          showNotice(`Saved "${created.name}" from AI Coach into your plans!`)
        }}
        onOpenSavedInEditor={handleOpenAiSavedInEditor}
      />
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
        backLabel={isClientEditor ? 'Back to Clients' : 'Back to Plans'}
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

  const activeCreator = activeLinkedSavedPlan
    ? getCreatorInfo(
        activeLinkedSavedPlan.created_by,
        activeLinkedSavedPlan.created_by_name,
        user?.email
      )
    : getCreatorInfo(personalPlan?.created_by, null, user?.email)

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-20">
      {/* Header */}
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
          <Layers className="w-7 h-7 text-emerald-600 dark:text-emerald-400" />
          Plans
        </h1>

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

          {aiStatus?.feature_enabled && aiStatus?.has_access && (
            <button
              type="button"
              onClick={() => handleOpenAiStudio(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-bold text-xs sm:text-sm shadow-md shadow-emerald-600/20 transition-all flex-shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              Build with AI
            </button>
          )}

          <button
            type="button"
            onClick={handleOpenCreatePersonal}
            disabled={!canCreateMoreSaved}
            title={
              canCreateMoreSaved
                ? 'Create a new workout plan'
                : `Saved plan limit reached (${savedCount}/${savedLimit}) — delete an existing plan first`
            }
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-xs sm:text-sm shadow-md shadow-emerald-600/20 transition-all flex-shrink-0"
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
              Create a plan from scratch or start with a split template.
            </p>
          </div>
          <div className="flex items-center justify-center gap-2.5 flex-wrap">
            {aiStatus?.feature_enabled && aiStatus?.has_access && (
              <button
                type="button"
                onClick={() => handleOpenAiStudio(null)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
              >
                <Sparkles className="w-4 h-4" />
                Build with AI
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenCreatePersonal}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all"
            >
              <Plus className="w-4 h-4 stroke-[3]" />
              Create Your First Plan
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {!personalPlan && inactiveSavedPlans.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-slate-100/80 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2.5">
              <Zap className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
              <span>
                No active plan this week. Click{' '}
                <strong className="text-slate-900 dark:text-white">Set Active</strong> on a plan
                below to show it on your Dashboard.
              </span>
            </div>
          )}

          {/* 1. Pinned Active Weekly Plan (1 max per user) */}
          {personalPlan && (
            <PlanListCard
              title={activeLinkedSavedPlan?.name || formatSplitTitle(personalPlan.split_type)}
              description={activeLinkedSavedPlan?.description ?? null}
              splitType={personalPlan.split_type}
              isActive={true}
              effectiveDate={personalPlan.week_start}
              planStatus={personalPlan.status}
              createdByLabel={activeCreator.label}
              isOwnPlan={activeCreator.isOwn}
              dayCount={activeDays.length}
              exerciseCount={personalPlan.exercises.length}
              loggedCount={activeProgress.logged}
              isExpanded={Boolean(expandedKeys[`active-${personalPlan.id}`])}
              days={activeDays}
              isCoach={isCoach}
              rollingOver={rollingOver}
              onToggleExpand={() => handleToggleExpand(`active-${personalPlan.id}`)}
              onShare={() => {
                if (activeLinkedSavedPlan) {
                  setSharingPlan(activeLinkedSavedPlan)
                } else {
                  setErrorBanner(
                    'Click Edit and Save Changes once to sync this legacy plan before sharing.'
                  )
                }
              }}
              onEdit={handleOpenEditActive}
              onDelete={() =>
                setDeleteTarget(
                  activeLinkedSavedPlan
                    ? {
                        type: 'active_saved',
                        savedPlan: activeLinkedSavedPlan,
                        activePlan: personalPlan,
                      }
                    : { type: 'active_legacy', activePlan: personalPlan }
                )
              }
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
            const creator = getCreatorInfo(sp.created_by, sp.created_by_name, user?.email)

            return (
              <PlanListCard
                key={sp.id}
                title={sp.name}
                description={sp.description}
                splitType={sp.split_type}
                isActive={false}
                createdByLabel={creator.label}
                isOwnPlan={creator.isOwn}
                dayCount={sp.day_count}
                exerciseCount={sp.exercise_count}
                updatedAt={sp.updated_at}
                isExpanded={Boolean(expandedKeys[key])}
                loadingDetails={Boolean(loadingDetailIds[sp.id])}
                days={detail ? savedPlanToBuilderDays(detail) : null}
                isCoach={isCoach}
                onToggleExpand={() => handleToggleExpand(key, sp.id)}
                onShare={() => setSharingPlan(sp)}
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

      {/* Modal 1: Share Plan by Email (or Coach Roster) */}
      <SharePlanModal
        plan={sharingPlan}
        isCoach={isCoach}
        coachClients={coachClients}
        onClose={() => setSharingPlan(null)}
        onShare={handleShareSavedPlan}
      />

      {/* Modal 2: Set Saved Plan as Active (with Effective Date & Active Plan Caution) */}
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
                  Caution: Active Plan Switch
                </p>
                <p>
                  You currently have an active plan (Effective: {personalPlan.week_start}).
                  Activating this plan for <strong>{activateWeekStart}</strong> will switch your
                  active schedule (and replace logs if targeting the same week). Your previous saved
                  plan remains safely in your list.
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

      {/* Modal 3: Delete Confirmation */}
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
                    ? 'This permanently removes this plan from your saved collection.'
                    : `This plan is currently Active for week of ${deleteTarget.activePlan.week_start}. Deleting it removes both the saved plan and this active training week.`}
                </p>
              </div>
            </div>

            {deleteTarget.type !== 'saved_inactive' && (
              <div className="p-3.5 rounded-2xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>
                  Any workout logs recorded on this active week will also be permanently deleted.
                </span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition-colors"
              >
                {deleting
                  ? 'Deleting...'
                  : deleteTarget.type === 'saved_inactive'
                  ? 'Yes, Delete Plan'
                  : 'Yes, Delete Active Plan'}
              </button>
            </div>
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
                    Customize &amp; Send to Client
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Pre-load &ldquo;{assigningPlan.name}&rdquo; to tailor and send to a client&apos;s
                    Saved Plans.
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

            <form
              onSubmit={handleAssignLookupByEmail}
              className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800"
            >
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
