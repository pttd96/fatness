import React, { useState, useEffect, useCallback } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  BarChart3,
  Calendar,
  Clock,
  Copy,
  Edit3,
  Flame,
  Layers,
  Plus,
  Search,
  Sparkles,
  TrendingUp,
  User,
  Users,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { sumPlanCardioCalories } from '../lib/calorieCalculator'
import { computePlanProgress } from '../lib/planBuilder'
import type { ClientLookupResponse } from '../types'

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

function formatBodyMetrics(client: ClientLookupResponse): string | null {
  const parts: string[] = []
  if (client.height_cm) parts.push(`${client.height_cm} cm`)
  if (client.weight_kg) parts.push(`${client.weight_kg} kg`)
  if (client.age) parts.push(`${client.age}y`)
  return parts.length > 0 ? parts.join(' · ') : null
}

export function CoachClients() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const urlEmail = searchParams.get('email')

  const [searchEmail, setSearchEmail] = useState('')
  const [loadingRoster, setLoadingRoster] = useState(true)
  const [loadingLookup, setLoadingLookup] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [assignedClients, setAssignedClients] = useState<ClientLookupResponse[]>([])
  const [highlightedClientId, setHighlightedClientId] = useState<string | null>(null)
  const [lookupResult, setLookupResult] = useState<ClientLookupResponse | null>(null)
  const [rollingOverClientId, setRollingOverClientId] = useState<string | null>(null)

  const lookupUnassignedClient = useCallback(async (emailToSearch: string) => {
    const trimmed = emailToSearch.trim()
    if (!trimmed) return

    setLoadingLookup(true)
    setLookupError(null)
    setLookupResult(null)
    try {
      const data = await api.coach.lookupClient(trimmed)
      setLookupResult(data)
      setHighlightedClientId(data.client_id)
    } catch (err: any) {
      setLookupError(err.message || 'Failed to find client. Please verify the email.')
    } finally {
      setLoadingLookup(false)
    }
  }, [])

  // Load assigned clients roster once on mount; resolve ?email=... against roster first to avoid extra requests
  useEffect(() => {
    let cancelled = false

    async function init() {
      setLoadingRoster(true)
      let roster: ClientLookupResponse[] = []
      try {
        roster = (await api.coach.listClients()) || []
        if (!cancelled) {
          setAssignedClients(roster)
        }
      } catch (err) {
        console.error('Failed to load assigned clients', err)
      } finally {
        if (!cancelled) setLoadingRoster(false)
      }

      if (cancelled || !urlEmail?.trim()) return

      const normalized = urlEmail.trim().toLowerCase()
      const matchedInRoster = roster.find(
        (c) => c.email?.trim().toLowerCase() === normalized
      )
      if (matchedInRoster) {
        setHighlightedClientId(matchedInRoster.client_id)
        setLookupResult(null)
        setLookupError(null)
      } else {
        setSearchEmail(urlEmail.trim())
        await lookupUnassignedClient(urlEmail)
      }
    }

    init()
    return () => {
      cancelled = true
    }
  }, [urlEmail, lookupUnassignedClient])

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = searchEmail.trim()
    if (!trimmed) return

    const normalized = trimmed.toLowerCase()
    const matchedInRoster = assignedClients.find(
      (c) => c.email?.trim().toLowerCase() === normalized
    )

    if (matchedInRoster) {
      // Already loaded in roster — highlight immediately with zero network requests
      setHighlightedClientId(matchedInRoster.client_id)
      setLookupResult(null)
      setLookupError(null)
      return
    }

    await lookupUnassignedClient(trimmed)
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

  const renderClientCard = (
    client: ClientLookupResponse,
    options?: { isExternalLookup?: boolean; onDismiss?: () => void }
  ) => {
    const progress = computePlanProgress(client.active_plan)
    const weeklyCardioKcal = sumPlanCardioCalories(client.active_plan?.exercises, client)
    const bodyMetrics = formatBodyMetrics(client)
    const isHighlighted = highlightedClientId === client.client_id
    const hasPlan = Boolean(client.active_plan)
    const isCompleted = client.active_plan?.status === 'completed'
    const isRolling = rollingOverClientId === client.client_id

    return (
      <div
        key={client.client_id}
        onClick={() => setHighlightedClientId(client.client_id)}
        className={`cursor-pointer rounded-3xl bg-white dark:bg-slate-900 border p-5 flex flex-col justify-between gap-4 transition-all shadow-xs ${
          isHighlighted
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
                {bodyMetrics && (
                  <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-0.5">
                    {bodyMetrics}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-shrink-0">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                  !hasPlan
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                    : isCompleted
                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                }`}
              >
                {!hasPlan ? 'No Plan' : isCompleted ? '✓ Done' : 'Active'}
              </span>
              {options?.isExternalLookup && options.onDismiss && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    options.onDismiss?.()
                  }}
                  title="Dismiss lookup result"
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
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
            {weeklyCardioKcal > 0 && (
              <span
                title="Estimated weekly cardio calories burned from logged heart rate sessions"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-orange-50 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border border-orange-200/70 dark:border-orange-800/70 font-mono font-bold tabular-nums"
              >
                <Flame className="w-2.5 h-2.5 text-orange-500 dark:text-orange-400" />~
                {weeklyCardioKcal.toLocaleString()} kcal
              </span>
            )}
          </div>

          {/* Progress Section */}
          {hasPlan && client.active_plan ? (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] gap-2">
                <span className="font-semibold text-slate-600 dark:text-slate-400 capitalize truncate">
                  {client.active_plan.split_type.replace(/_/g, ' ')} •{' '}
                  {client.active_plan.week_start}
                </span>
                <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums flex-shrink-0">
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
                onClick={() => navigate(`/builder?clientId=${client.client_id}&mode=edit`)}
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
              <button
                type="button"
                onClick={() => navigate(`/builder?clientId=${client.client_id}&mode=new`)}
                title="Create a brand-new split for this client"
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 transition-all"
              >
                <Layers className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => navigate(`/builder?clientId=${client.client_id}&mode=new`)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-xs transition-all"
            >
              <Plus className="w-3.5 h-3.5 stroke-[3]" />
              Create Plan in Builder
            </button>
          )}
        </div>
      </div>
    )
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
              Monitor athlete progress at a glance and jump straight into Plan Builder whenever you need to create, edit, or roll over a client&apos;s program.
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
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-xs space-y-4">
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
          <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-sm font-medium flex items-center gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <span>{lookupError}</span>
          </div>
        )}

        {/* Unassigned Athlete Lookup Result Card */}
        {lookupResult && (
          <div className="pt-2 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Lookup Result
            </p>
            <div className="max-w-md">
              {renderClientCard(lookupResult, {
                isExternalLookup: true,
                onDismiss: () => setLookupResult(null),
              })}
            </div>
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
            {assignedClients.map((client) => renderClientCard(client))}
          </div>
        )}
      </div>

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
            Plan editing lives exclusively in Plan Builder, reserving this space for deeper client insights such as weekly volume trends, adherence history, and PR progression.
          </p>
        </div>
      </div>
    </div>
  )
}
