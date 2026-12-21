import React, { useState, useEffect, useCallback } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertCircle,
  BarChart3,
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Flame,
  Layers,
  Link2,
  Plus,
  Search,
  Sparkles,
  TrendingUp,
  User,
  Users,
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
import type { ClientLookupResponse, PlannedExerciseWithDetails } from '../types'

function formatRelativeTime(dateString: string | null): string {
  if (!dateString) return 'No logs yet'
  try {
    const date = new Date(dateString)
    const diffMs = Date.now() - date.getTime()
    const diffMin = Math.floor(diffMs / 60000)
    const diffHour = Math.floor(diffMin / 60)
    const diffDay = Math.floor(diffHour / 24)
    if (diffMin < 1) return 'Just now'
    if (diffMin < 60) return `${diffMin}m ago`
    if (diffHour < 24) return `${diffHour}h ago`
    if (diffDay === 1) return 'Yesterday'
    if (diffDay < 7) return `${diffDay}d ago`
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  } catch {
    return '—'
  }
}

export function CoachClients() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const urlEmail = searchParams.get('email')

  const [searchEmail, setSearchEmail] = useState(urlEmail || '')
  const [loadingRoster, setLoadingRoster] = useState(true)
  const [loadingLookup, setLoadingLookup] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [assignedClients, setAssignedClients] = useState<ClientLookupResponse[]>([])
  const [selectedClient, setSelectedClient] = useState<ClientLookupResponse | null>(null)
  const [rollingOverClientId, setRollingOverClientId] = useState<string | null>(null)

  const performLookup = useCallback(
    async (emailToSearch: string, syncUrl = true) => {
      const trimmed = emailToSearch.trim()
      if (!trimmed) return

      setLoadingLookup(true)
      setLookupError(null)
      try {
        const data = await api.coach.lookupClient(trimmed)
        setSelectedClient(data)
        setSearchEmail(data.email || trimmed)
        if (syncUrl && data.email) {
          setSearchParams({ email: data.email }, { replace: true })
        }
      } catch (err: any) {
        setLookupError(err.message || 'Failed to find client. Please verify the email.')
        setSelectedClient(null)
      } finally {
        setLoadingLookup(false)
      }
    },
    [setSearchParams]
  )

  // Load assigned clients roster on mount
  useEffect(() => {
    let cancelled = false
    async function loadRoster() {
      setLoadingRoster(true)
      try {
        const clients = await api.coach.listClients()
        if (!cancelled) {
          setAssignedClients(clients || [])
        }
      } catch (err) {
        console.error('Failed to load assigned clients', err)
      } finally {
        if (!cancelled) setLoadingRoster(false)
      }
    }
    loadRoster()
    return () => {
      cancelled = true
    }
  }, [])

  // Auto-select client when ?email=... is in URL (e.g. from NotificationBell or Plan Builder return)
  useEffect(() => {
    if (urlEmail && urlEmail.trim()) {
      setSearchEmail(urlEmail)
      performLookup(urlEmail, false)
    }
  }, [urlEmail, performLookup])

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    await performLookup(searchEmail, true)
  }

  const handleQuickRollover = async (client: ClientLookupResponse) => {
    setRollingOverClientId(client.client_id)
    try {
      await api.coach.rolloverPlan(client.client_id)
      navigate(`/builder?clientId=${client.client_id}&mode=edit&rolledOver=1`)
    } catch (err: any) {
      alert(`Failed to roll over plan: ${err.message}`)
    } finally {
      setRollingOverClientId(null)
    }
  }

  // Roster KPI computations
  const totalClients = assignedClients.length
  const activePlansCount = assignedClients.filter(
    (c) => c.active_plan && c.active_plan.status === 'active'
  ).length
  const needsPlanCount = assignedClients.filter(
    (c) => !c.active_plan || c.active_plan.status === 'completed'
  ).length
  const clientsWithPlans = assignedClients.filter((c) => c.active_plan)
  const avgCompletionPercent =
    clientsWithPlans.length > 0
      ? Math.round(
          clientsWithPlans.reduce(
            (sum, c) => sum + computePlanProgress(c.active_plan).percent,
            0
          ) / clientsWithPlans.length
        )
      : 0

  // Group selected client's exercises by day for read-only preview
  const selectedProgress = computePlanProgress(selectedClient?.active_plan)
  const selectedWeeklyCardioKcal = sumPlanCardioCalories(
    selectedClient?.active_plan?.exercises,
    selectedClient
  )
  const selectedBodySummaryParts: string[] = []
  if (selectedClient?.height_cm != null) selectedBodySummaryParts.push(`${selectedClient.height_cm} cm`)
  if (selectedClient?.weight_kg != null) selectedBodySummaryParts.push(`${selectedClient.weight_kg} kg`)
  if (selectedClient?.age != null) selectedBodySummaryParts.push(`${selectedClient.age}y`)
  if (selectedClient?.biological_sex) {
    selectedBodySummaryParts.push(
      selectedClient.biological_sex === 'male' ? 'Male' : 'Female'
    )
  }
  const selectedDays: { dayIndex: number; dayLabel: string; exercises: PlannedExerciseWithDetails[] }[] = []
  if (selectedClient?.active_plan?.exercises) {
    const map = new Map<number, { dayLabel: string; exercises: PlannedExerciseWithDetails[] }>()
    const sorted = [...selectedClient.active_plan.exercises].sort((a, b) => {
      if (a.day_index !== b.day_index) return a.day_index - b.day_index
      return (a.exercise_order || 0) - (b.exercise_order || 0)
    })
    for (const ex of sorted) {
      if (!map.has(ex.day_index)) {
        map.set(ex.day_index, {
          dayLabel: ex.day_label || `Day ${ex.day_index}`,
          exercises: [],
        })
      }
      map.get(ex.day_index)!.exercises.push(ex)
    }
    Array.from(map.entries())
      .sort(([a], [b]) => a - b)
      .forEach(([dayIndex, info]) => {
        selectedDays.push({ dayIndex, ...info })
      })
  }

  return (
    <div className="space-y-8 pb-16 animate-in fade-in duration-200">
      {/* Header Banner */}
      <div className="rounded-3xl bg-gradient-to-r from-emerald-800 via-teal-900 to-slate-900 p-7 sm:p-8 text-white shadow-xl relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              <User className="w-3.5 h-3.5" /> Coach Portal
            </div>
            <h1 className="text-3xl font-black tracking-tight">Client Roster &amp; Status</h1>
            <p className="text-slate-300 text-sm leading-relaxed">
              Monitor athlete progress, review weekly workout logs, and jump directly into Plan Builder whenever you need to create or update a client&apos;s program.
            </p>
          </div>

          <Link
            to="/builder?mode=new"
            className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs shadow-lg shadow-emerald-950/30 transition-all self-start md:self-auto"
          >
            <Layers className="w-4 h-4" />
            Open Plan Builder
          </Link>
        </div>
      </div>

      {/* Roster KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            <span>Assigned Clients</span>
            <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2">
            {loadingRoster ? '—' : totalClients}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            In your coaching roster
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            <span>Active Plans</span>
            <Calendar className="w-4 h-4 text-teal-600 dark:text-teal-400" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2">
            {loadingRoster ? '—' : activePlansCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Currently in progress
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            <span>Avg. Completion</span>
            <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-2">
            {loadingRoster ? '—' : `${avgCompletionPercent}%`}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Across scheduled plans
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
            <span>Needs Next Plan</span>
            <Sparkles className="w-4 h-4 text-amber-500 dark:text-amber-400" />
          </div>
          <p className="text-2xl font-black text-slate-900 dark:text-white mt-2">
            {loadingRoster ? '—' : needsPlanCount}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            No plan or completed week
          </p>
        </div>
      </div>

      {/* Email Lookup Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-xs">
        <form onSubmit={handleLookupSubmit} className="space-y-2">
          <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-2">
            Look Up Any Client by Email
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute left-4 top-3.5 w-5 h-5 text-slate-400" />
              <input
                type="email"
                required
                placeholder="Enter client's email (e.g. athlete@example.com)..."
                value={searchEmail}
                onChange={(e) => setSearchEmail(e.target.value)}
                className="w-full pl-12 pr-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-2xl text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
              />
            </div>
            <button
              type="submit"
              disabled={loadingLookup || !searchEmail.trim()}
              className="px-6 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-sm shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2 flex-shrink-0"
            >
              {loadingLookup ? (
                <>
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  Searching...
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" /> Look Up Client
                </>
              )}
            </button>
          </div>
        </form>

        {lookupError && (
          <div className="mt-4 p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm font-medium flex items-center gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{lookupError}</span>
          </div>
        )}
      </div>

      {/* Assigned Clients Roster Cards */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            Assigned Clients ({assignedClients.length})
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Click a client card to inspect their weekly logs
          </span>
        </div>

        {loadingRoster ? (
          <div className="p-10 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
            <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-emerald-600 mr-3" />
            Loading client roster...
          </div>
        ) : assignedClients.length === 0 ? (
          <div className="p-10 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
            <Users className="w-9 h-9 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="font-bold text-slate-800 dark:text-slate-200 text-sm">
              No assigned clients yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Clients who set your coach email in their Settings will appear here automatically. You can also look up any registered athlete by email above.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {assignedClients.map((client) => {
              const progress = computePlanProgress(client.active_plan)
              const isSelected = selectedClient?.client_id === client.client_id
              const hasPlan = Boolean(client.active_plan)
              const isCompleted = client.active_plan?.status === 'completed'
              const isRolling = rollingOverClientId === client.client_id

              return (
                <div
                  key={client.client_id}
                  onClick={() => {
                    setSelectedClient(client)
                    if (client.email) {
                      setSearchEmail(client.email)
                      setSearchParams({ email: client.email }, { replace: true })
                    }
                  }}
                  className={`cursor-pointer rounded-3xl bg-white dark:bg-slate-900 border p-5 flex flex-col justify-between gap-4 transition-all shadow-xs ${
                    isSelected
                      ? 'border-emerald-500 dark:border-emerald-500 ring-2 ring-emerald-500/20 shadow-md'
                      : 'border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700 hover:shadow-md'
                  }`}
                >
                  <div className="space-y-4">
                    {/* Client Header */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center text-emerald-700 dark:text-emerald-400 font-black text-base flex-shrink-0">
                          {(client.display_name || client.email || 'A')[0].toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-slate-900 dark:text-white text-sm truncate">
                            {client.display_name || 'Athlete'}
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {client.email}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider flex-shrink-0 border ${
                          !hasPlan
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                            : isCompleted
                            ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                        }`}
                      >
                        {!hasPlan ? 'No Plan' : isCompleted ? '✓ Done' : 'Active'}
                      </span>
                    </div>

                    {/* Profile Chips */}
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold capitalize">
                        {client.goal || 'Hypertrophy'}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold capitalize">
                        {client.fitness_level || 'Intermediate'}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                        {client.training_days_per_week || 4}d/wk
                      </span>
                    </div>

                    {/* Progress Section */}
                    {hasPlan && client.active_plan ? (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-600 dark:text-slate-400 capitalize truncate">
                            {client.active_plan.split_type.replace(/_/g, ' ')} •{' '}
                            {client.active_plan.week_start}
                          </span>
                          <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {progress.logged}/{progress.total} ({progress.percent}%)
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-300"
                            style={{ width: `${progress.percent}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500">
                          <span>{progress.dayCount} training days</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-2.5 h-2.5" />
                            {formatRelativeTime(progress.lastLoggedAt)}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-dashed border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                        No workout plan assigned yet.
                      </div>
                    )}
                  </div>

                  {/* Card Actions (Direct to Plan Builder) */}
                  <div
                    className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {hasPlan ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/builder?clientId=${client.client_id}&mode=edit`)
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-emerald-600 dark:bg-slate-800 dark:hover:bg-emerald-600 text-white font-bold text-xs transition-all"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit Plan
                        </button>
                        <button
                          type="button"
                          disabled={isRolling}
                          onClick={() => handleQuickRollover(client)}
                          title="Roll over plan to next week and edit in Plan Builder"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-xs transition-all disabled:opacity-50"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          {isRolling ? '...' : 'Roll Over'}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/builder?clientId=${client.client_id}&mode=new`)
                        }
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-xs transition-all"
                      >
                        <Plus className="w-3.5 h-3.5 stroke-[3]" />
                        Create Plan in Builder
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Selected Client Detailed Status & Read-Only Session Log Preview */}
      {selectedClient && (
        <div className="space-y-6 pt-4 border-t border-slate-200 dark:border-slate-800">
          {/* Athlete Profile Summary Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/80 border border-emerald-300 dark:border-emerald-800 flex items-center justify-center text-emerald-700 dark:text-emerald-400 font-black text-xl flex-shrink-0">
                {(selectedClient.display_name || selectedClient.email || 'A')[0].toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                    {selectedClient.display_name || 'Athlete'}
                  </h2>
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                    CLIENT
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedClient.email}
                </p>
                {selectedBodySummaryParts.length > 0 && (
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                    {selectedBodySummaryParts.join(' · ')}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-400 tracking-wider">
                  Experience
                </div>
                <div className="text-sm font-black text-slate-800 dark:text-slate-200 capitalize mt-0.5">
                  {selectedClient.fitness_level || 'Intermediate'}
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-400 tracking-wider">
                  Goal
                </div>
                <div className="text-sm font-black text-slate-800 dark:text-slate-200 capitalize mt-0.5">
                  {selectedClient.goal || 'Hypertrophy'}
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-400 tracking-wider">
                  Split Type
                </div>
                <div className="text-sm font-black text-slate-800 dark:text-slate-200 capitalize mt-0.5">
                  {(selectedClient.split_type || 'push_pull_legs').replace(/_/g, ' ')}
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700">
                <div className="text-[10px] font-bold uppercase text-slate-400 tracking-wider">
                  Days/Week
                </div>
                <div className="text-sm font-black text-slate-800 dark:text-slate-200 mt-0.5">
                  {selectedClient.training_days_per_week || 4} Days
                </div>
              </div>
            </div>
          </div>

          {/* Weekly Plan Status & Read-Only Preview */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    Current Plan Status &amp; Athlete Logs
                  </h3>
                  {selectedClient.active_plan && (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                        selectedClient.active_plan.status === 'completed'
                          ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                          : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                      }`}
                    >
                      {selectedClient.active_plan.status === 'completed' ? '✓ Completed' : 'Active'}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedClient.active_plan
                    ? `Week of ${selectedClient.active_plan.week_start} • Split: ${selectedClient.active_plan.split_type.replace(/_/g, ' ')} • Last activity: ${formatRelativeTime(selectedProgress.lastLoggedAt)}`
                    : 'No weekly plan currently scheduled for this athlete.'}
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
                {selectedClient.active_plan ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/builder?clientId=${selectedClient.client_id}&mode=edit`)
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-emerald-600 dark:bg-slate-800 dark:hover:bg-emerald-600 text-white font-bold text-xs shadow-xs transition-all"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-emerald-400" />
                      Edit Plan in Builder
                    </button>
                    <button
                      type="button"
                      disabled={rollingOverClientId === selectedClient.client_id}
                      onClick={() => handleQuickRollover(selectedClient)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {rollingOverClientId === selectedClient.client_id
                        ? 'Rolling Over...'
                        : 'Roll Over to Next Week'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        navigate(`/builder?clientId=${selectedClient.client_id}&mode=new`)
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 font-bold text-xs transition-all"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      New Split
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/builder?clientId=${selectedClient.client_id}&mode=new`)
                    }
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
                  >
                    <Plus className="w-4 h-4 stroke-[3]" />
                    Create Plan in Builder
                  </button>
                )}
              </div>
            </div>

            {selectedClient.active_plan && selectedDays.length > 0 ? (
              <>
                {/* Weekly Completion Progress Bar */}
                <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <span>Weekly Adherence</span>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedWeeklyCardioKcal > 0 && (
                        <span
                          title="Estimated total (gross) cardio calories burned from this athlete's logged heart rate sessions"
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200/80 dark:border-orange-800/80 tabular-nums"
                        >
                          <Flame className="w-3 h-3 text-orange-500 dark:text-orange-400" />
                          ~{selectedWeeklyCardioKcal.toLocaleString()} kcal cardio
                        </span>
                      )}
                      <span className="font-bold text-emerald-700 dark:text-emerald-400">
                        {selectedProgress.logged} / {selectedProgress.total} movements logged (
                        {selectedProgress.percent}%)
                      </span>
                    </div>
                  </div>
                  <div className="w-full h-3 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden p-0.5 border border-slate-200/60 dark:border-slate-700/60">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-500 to-teal-500 rounded-full transition-all duration-500"
                      style={{ width: `${selectedProgress.percent}%` }}
                    />
                  </div>
                </div>

                {/* Read-Only Session Cards Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {selectedDays.map((day) => {
                    const completedCount = day.exercises.filter(
                      (e) => e.status === 'completed' || Boolean(e.logged_at)
                    ).length
                    const isAllDone =
                      completedCount === day.exercises.length && day.exercises.length > 0
                    const dayBlocks = buildDayBlocks(day.exercises)

                    const renderReadOnlyExercise = (
                      ex: PlannedExerciseWithDetails,
                      label: string,
                      inSuperset: boolean
                    ) => {
                      const isLogged = ex.status === 'completed' || Boolean(ex.logged_at)
                      const restBadge = !inSuperset ? formatRestSeconds(ex.rest_seconds) : null

                      return (
                        <div
                          key={ex.id}
                          className={`p-3 rounded-xl border space-y-1 ${
                            inSuperset
                              ? 'bg-white/90 dark:bg-slate-900/90 border-indigo-100 dark:border-indigo-900/60'
                              : isLogged
                              ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200/60 dark:border-emerald-900/50'
                              : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              {isLogged ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                              ) : (
                                <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 flex-shrink-0" />
                              )}
                              <span
                                className={`font-mono text-[11px] font-bold flex-shrink-0 ${
                                  inSuperset
                                    ? 'px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {label}
                              </span>
                              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {ex.exercise_name}
                              </span>
                              {isCardioExercise(ex) && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200 dark:border-orange-800">
                                  <Activity className="w-2.5 h-2.5" />
                                  Cardio
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 flex-shrink-0">
                              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                                {isCardioExercise(ex)
                                  ? formatCardioTargetSummary(ex)
                                  : `${ex.target_sets}×${ex.target_reps}${
                                      ex.target_weight_kg ? ` · ${ex.target_weight_kg}kg` : ''
                                    }`}
                                {restBadge ? ` · ${restBadge}` : ''}
                              </span>
                              {ex.youtube_url && (
                                <a
                                  href={ex.youtube_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-slate-400 hover:text-rose-500 dark:hover:text-rose-400"
                                  title="Watch tutorial"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>

                          {ex.actual_log && (() => {
                            const cardioCalorieRes = isCardioExercise(ex)
                              ? estimateCardioCaloriesFromLog(
                                  ex.actual_log,
                                  selectedClient,
                                  ex.target_duration_minutes
                                )
                              : null
                            return (
                              <div className="flex flex-wrap items-center gap-2 pl-6">
                                <p className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                                  Logged: <span className="font-mono">{ex.actual_log}</span>
                                </p>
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
                            )
                          })()}
                          {ex.coaching_notes && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 italic pl-6">
                              Note: {ex.coaching_notes}
                            </p>
                          )}
                        </div>
                      )
                    }

                    return (
                      <div
                        key={day.dayIndex}
                        className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-xs space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                          <div>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                              Day {day.dayIndex}
                            </span>
                            <h4 className="font-bold text-slate-900 dark:text-white text-base mt-1">
                              {day.dayLabel}
                            </h4>
                          </div>
                          <span
                            className={`text-xs font-bold px-2.5 py-1 rounded-full border ${
                              isAllDone
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {completedCount}/{day.exercises.length} logged
                          </span>
                        </div>

                        <div className="space-y-2">
                          {dayBlocks.map((block) => {
                            if (block.type === 'single') {
                              return renderReadOnlyExercise(
                                block.exercise,
                                `${block.slotNumber}.`,
                                false
                              )
                            }

                            const firstLabel = block.exercises[0]?.subLabel
                            const lastLabel =
                              block.exercises[block.exercises.length - 1]?.subLabel
                            const lastMember =
                              block.exercises[block.exercises.length - 1]?.exercise
                            const roundRestBadge = formatRestSeconds(lastMember?.rest_seconds)

                            return (
                              <div
                                key={block.groupId}
                                className="rounded-2xl border border-l-4 border-indigo-200/80 dark:border-indigo-800/70 border-l-indigo-500 dark:border-l-indigo-400 bg-indigo-50/35 dark:bg-indigo-950/20 p-2.5 space-y-1.5"
                              >
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700">
                                  <Link2 className="w-2.5 h-2.5" />
                                  Superset {firstLabel}–{lastLabel}
                                </span>

                                <div>
                                  {block.exercises.map((member, mIdx) => (
                                    <div key={member.exercise.id}>
                                      {renderReadOnlyExercise(
                                        member.exercise,
                                        member.subLabel,
                                        true
                                      )}
                                      {mIdx < block.exercises.length - 1 && (
                                        <SupersetConnector
                                          compact
                                          restSeconds={member.exercise.rest_seconds}
                                        />
                                      )}
                                    </div>
                                  ))}
                                </div>

                                {roundRestBadge && (
                                  <div className="pt-1 flex items-center justify-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                    <Clock className="w-2.5 h-2.5" />
                                    {lastMember?.rest_seconds === 0
                                      ? 'No rest between rounds'
                                      : `${roundRestBadge} rest between rounds`}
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
              </>
            ) : (
              <div className="p-10 text-center bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 space-y-4 shadow-xs">
                <Calendar className="w-10 h-10 mx-auto text-emerald-600 dark:text-emerald-400 opacity-80" />
                <div className="space-y-1">
                  <p className="font-bold text-base text-slate-800 dark:text-slate-200">
                    No active workout schedule
                  </p>
                  <p className="text-xs max-w-md mx-auto">
                    Create a personalized workout split for{' '}
                    {selectedClient.display_name || selectedClient.email} in Plan Builder.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/builder?clientId=${selectedClient.client_id}&mode=new`)
                  }
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
                >
                  <Plus className="w-4 h-4" /> Create Plan in Builder
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Future Analytics Placeholder Card */}
      <div className="p-5 rounded-3xl bg-slate-100/70 dark:bg-slate-900/60 border border-dashed border-slate-300 dark:border-slate-800 flex items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
        <div className="w-10 h-10 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-emerald-600 dark:text-emerald-400 flex-shrink-0">
          <BarChart3 className="w-5 h-5" />
        </div>
        <div>
          <p className="font-bold text-slate-800 dark:text-slate-200">
            Client Analytics Workspace
          </p>
          <p className="mt-0.5">
            Plan editing now lives exclusively in Plan Builder, reserving this page for deeper client insights such as weekly volume trends, adherence history, and PR progression.
          </p>
        </div>
      </div>
    </div>
  )
}
