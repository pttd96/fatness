import { useEffect, useMemo, useState } from 'react'
import {
  Bookmark,
  BookmarkPlus,
  Calendar,
  Download,
  FolderOpen,
  Layers,
  Loader2,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type { SavedPlanSummary } from '../types'

interface SavedPlansDrawerProps {
  isOpen: boolean
  onClose: () => void
  savedPlans: SavedPlanSummary[]
  count: number
  limit: number
  loading: boolean
  loadingPlanId: string | null
  deletingPlanId: string | null
  linkedSavedPlanId: string | null
  recipientLabel: string
  onLoadPlan: (plan: SavedPlanSummary) => void
  onDeletePlan: (plan: SavedPlanSummary) => Promise<void>
  onSaveCurrent: () => void
}

function formatSplitLabel(splitType: string): string {
  return splitType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function formatShortDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function SavedPlansDrawer({
  isOpen,
  onClose,
  savedPlans,
  count,
  limit,
  loading,
  loadingPlanId,
  deletingPlanId,
  linkedSavedPlanId,
  recipientLabel,
  onLoadPlan,
  onDeletePlan,
  onSaveCurrent,
}: SavedPlansDrawerProps) {
  const [searchQuery, setSearchQuery] = useState('')

  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      }
    }

    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  const filteredPlans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return savedPlans
    return savedPlans.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        p.split_type.replace(/_/g, ' ').toLowerCase().includes(q)
    )
  }, [savedPlans, searchQuery])

  if (!isOpen) return null

  const quotaPercent = limit > 0 ? Math.min(100, Math.round((count / limit) * 100)) : 100
  const isAtLimit = count >= limit
  const quotaBarColor = isAtLimit
    ? 'bg-rose-500'
    : quotaPercent >= 80
    ? 'bg-amber-500'
    : 'bg-emerald-500'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="saved-plans-drawer-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/55 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md h-full flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl"
      >
        {/* Header */}
        <div className="px-5 py-4 bg-slate-50/90 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 space-y-3 flex-shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                <FolderOpen className="w-4 h-4" />
              </div>
              <div>
                <h2
                  id="saved-plans-drawer-title"
                  className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight"
                >
                  My Saved Plans
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Loading into <span className="font-semibold text-slate-700 dark:text-slate-200">{recipientLabel}</span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close saved plans drawer"
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 rounded-xl transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Quota Meter */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-slate-600 dark:text-slate-400">
                Collection Quota
              </span>
              <span
                className={`font-mono font-bold ${
                  isAtLimit
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {count} / {limit} used
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${quotaBarColor}`}
                style={{ width: `${quotaPercent}%` }}
              />
            </div>
          </div>

          {/* Search + Save Current */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search saved plans..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:border-emerald-500 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                onClose()
                onSaveCurrent()
              }}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs flex-shrink-0 transition-colors"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Save Current
            </button>
          </div>
        </div>

        {/* List Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600 dark:text-emerald-400" />
              Loading your saved plans...
            </div>
          ) : savedPlans.length === 0 ? (
            <div className="py-14 px-5 text-center rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
              <div className="w-11 h-11 rounded-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shadow-2xs">
                <Bookmark className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  No saved plans yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Build or tweak any workout routine in Plan Builder, then click{' '}
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Save to Library
                  </span>{' '}
                  to reuse it anytime.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onSaveCurrent()
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs transition-colors"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Save Current Draft
              </button>
            </div>
          ) : filteredPlans.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              No saved plans match &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            filteredPlans.map((plan) => {
              const isLinked = linkedSavedPlanId === plan.id
              const isLoadingThis = loadingPlanId === plan.id
              const isDeletingThis = deletingPlanId === plan.id

              return (
                <div
                  key={plan.id}
                  className={`p-4 rounded-2xl border transition-all space-y-3 ${
                    isLinked
                      ? 'bg-emerald-50/50 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-800'
                      : 'bg-white dark:bg-slate-800/50 border-slate-200 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                          {formatSplitLabel(plan.split_type)}
                        </span>
                        {isLinked && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                            Loaded
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white leading-snug break-words">
                        {plan.name}
                      </h3>
                    </div>

                    <button
                      type="button"
                      disabled={isDeletingThis || isLoadingThis}
                      onClick={() => onDeletePlan(plan)}
                      title="Delete saved plan"
                      className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors flex-shrink-0"
                    >
                      {isDeletingThis ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {plan.description && (
                    <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {plan.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                    <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                      <span className="inline-flex items-center gap-1">
                        <Layers className="w-3 h-3" />
                        {plan.day_count}d · {plan.exercise_count} ex
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        {formatShortDate(plan.updated_at)}
                      </span>
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(loadingPlanId) || isDeletingThis}
                      onClick={() => onLoadPlan(plan)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-emerald-600 hover:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-2xs transition-colors"
                    >
                      {isLoadingThis ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Loading...
                        </>
                      ) : (
                        <>
                          <Download className="w-3 h-3" />
                          Load
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
