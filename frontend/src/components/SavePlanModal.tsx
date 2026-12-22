import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  FolderOpen,
  Layers,
  RefreshCw,
  X,
} from 'lucide-react'
import type { SavedPlanSummary } from '../types'

interface SavePlanModalProps {
  isOpen: boolean
  onClose: () => void
  savedPlans: SavedPlanSummary[]
  count: number
  limit: number
  linkedSavedPlan: { id: string; name: string; description: string | null } | null
  dayCount: number
  exerciseCount: number
  splitLabel: string
  onSaveNew: (name: string, description: string | null) => Promise<void>
  onUpdateExisting: (id: string, name: string, description: string | null) => Promise<void>
  onOpenLibrary: () => void
}

export function SavePlanModal({
  isOpen,
  onClose,
  savedPlans,
  count,
  limit,
  linkedSavedPlan,
  dayCount,
  exerciseCount,
  splitLabel,
  onSaveNew,
  onUpdateExisting,
  onOpenLibrary,
}: SavePlanModalProps) {
  const isAtLimit = count >= limit
  const hasExistingPlans = savedPlans.length > 0

  const [mode, setMode] = useState<'new' | 'update'>('new')
  const [targetId, setTargetId] = useState<string>('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!isOpen) return

    setError(null)
    setSubmitting(false)

    if (linkedSavedPlan) {
      setMode('update')
      setTargetId(linkedSavedPlan.id)
      setName(linkedSavedPlan.name)
      setDescription(linkedSavedPlan.description || '')
    } else if (isAtLimit && hasExistingPlans) {
      const first = savedPlans[0]
      setMode('update')
      setTargetId(first.id)
      setName(first.name)
      setDescription(first.description || '')
    } else {
      setMode('new')
      setTargetId(savedPlans[0]?.id || '')
      setName('')
      setDescription('')
    }
  }, [isOpen, linkedSavedPlan, isAtLimit, hasExistingPlans, savedPlans])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, submitting, onClose])

  if (!isOpen) return null

  const handleModeSwitch = (nextMode: 'new' | 'update') => {
    setError(null)
    setMode(nextMode)

    if (nextMode === 'update') {
      const chosen =
        savedPlans.find((p) => p.id === (linkedSavedPlan?.id || targetId)) || savedPlans[0]
      if (chosen) {
        setTargetId(chosen.id)
        setName(chosen.name)
        setDescription(chosen.description || '')
      }
    } else if (linkedSavedPlan) {
      setName(`${linkedSavedPlan.name} (Copy)`.slice(0, 120))
      setDescription(linkedSavedPlan.description || '')
    }
  }

  const handleSelectTarget = (nextId: string) => {
    setTargetId(nextId)
    const match = savedPlans.find((p) => p.id === nextId)
    if (match) {
      setName(match.name)
      setDescription(match.description || '')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError('Please enter a name for this saved plan.')
      return
    }

    if (mode === 'new' && isAtLimit) {
      setError(`Saved plan limit reached (${count}/${limit}). Update an existing plan or delete one first.`)
      return
    }

    if (mode === 'update' && !targetId) {
      setError('Please select a saved plan to update.')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      const trimmedDesc = description.trim() || null
      if (mode === 'update') {
        await onUpdateExisting(targetId, trimmedName, trimmedDesc)
      } else {
        await onSaveNew(trimmedName, trimmedDesc)
      }
      onClose()
    } catch (err: any) {
      setError(err?.message || 'Failed to save plan to your library.')
    } finally {
      setSubmitting(false)
    }
  }

  const quotaPercent = limit > 0 ? Math.min(100, Math.round((count / limit) * 100)) : 100
  const quotaBarColor =
    count >= limit
      ? 'bg-rose-500'
      : quotaPercent >= 80
      ? 'bg-amber-500'
      : 'bg-emerald-500'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-plan-modal-title"
      onClick={() => !submitting && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 flex-shrink-0">
              <BookmarkPlus className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="save-plan-modal-title"
                className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight"
              >
                Save Plan to Library
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Keep a reusable copy in your collection to apply anytime.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close save plan modal"
            className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {/* Quota Meter */}
          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">
                Collection Storage
              </span>
              <span
                className={`font-mono font-extrabold ${
                  isAtLimit
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-700 dark:text-slate-200'
                }`}
              >
                {count} / {limit} saved plans
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${quotaBarColor}`}
                style={{ width: `${quotaPercent}%` }}
              />
            </div>
          </div>

          {/* Mode Toggle (when user has existing saved plans) */}
          {hasExistingPlans && (
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                disabled={isAtLimit}
                onClick={() => handleModeSwitch('new')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                  mode === 'new'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-45 disabled:cursor-not-allowed'
                }`}
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Save as New{linkedSavedPlan ? ' Copy' : ''}
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('update')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all ${
                  mode === 'update'
                    ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Update Existing
              </button>
            </div>
          )}

          {/* Limit Warning Banner */}
          {isAtLimit && (
            <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <p className="font-semibold">
                  You&apos;ve reached your saved plan limit ({count}/{limit}).
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Update one of your existing saved plans below, or delete an older plan to free a slot.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onOpenLibrary()
                  }}
                  className="inline-flex items-center gap-1 font-bold underline hover:no-underline text-amber-900 dark:text-amber-100"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Manage Saved Plans
                </button>
              </div>
            </div>
          )}

          {/* Existing Plan Selector when Updating */}
          {mode === 'update' && hasExistingPlans && (
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
                Saved Plan to Overwrite *
              </label>
              <select
                value={targetId}
                onChange={(e) => handleSelectTarget(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
              >
                {savedPlans.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {sp.name} ({sp.day_count}d · {sp.exercise_count} ex)
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Plan Name */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Plan Name *
            </label>
            <input
              type="text"
              required
              maxLength={120}
              placeholder="e.g. Hypertrophy PPL — 6 Day, Beginner Upper/Lower"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1.5">
              Description / Notes (Optional)
            </label>
            <textarea
              rows={2}
              maxLength={500}
              placeholder="e.g. Great for intermediate lifters focusing on upper chest and back volume..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all resize-none"
            />
          </div>

          {/* Snapshot Summary */}
          <div className="px-3.5 py-2.5 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/60 flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300">
            <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-slate-900 dark:text-white">
                {dayCount} {dayCount === 1 ? 'day' : 'days'} · {exerciseCount}{' '}
                {exerciseCount === 1 ? 'exercise' : 'exercises'} · {splitLabel}
              </span>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Saves structure, targets, supersets, rest timers, and coaching cues. Active workout logs are never included or modified.
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || (mode === 'new' && isAtLimit)}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-600/20 transition-all"
            >
              <Check className="w-4 h-4" />
              {submitting
                ? 'Saving...'
                : mode === 'update'
                ? 'Update Saved Plan'
                : 'Save to Library'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
