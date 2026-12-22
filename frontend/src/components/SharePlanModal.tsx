import { useEffect, useState } from 'react'
import { AlertTriangle, Layers, Mail, Send, Share2, Users, X } from 'lucide-react'
import type { ClientLookupResponse, SavedPlanSummary } from '../types'

interface SharePlanModalProps {
  plan: SavedPlanSummary | null
  isCoach: boolean
  coachClients?: ClientLookupResponse[]
  onClose: () => void
  onShare: (planId: string, recipientEmail: string) => Promise<void>
}

export function SharePlanModal({
  plan,
  isCoach,
  coachClients = [],
  onClose,
  onShare,
}: SharePlanModalProps) {
  const [recipientEmail, setRecipientEmail] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!plan) return
    setRecipientEmail('')
    setError(null)
    setSubmitting(false)

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [plan, submitting, onClose])

  if (!plan) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = recipientEmail.trim()
    if (!trimmed) {
      setError('Please enter a recipient email address.')
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      await onShare(plan.id, trimmed)
      onClose()
    } catch (err: any) {
      setError(err?.message || 'Failed to share plan.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-plan-modal-title"
      onClick={() => !submitting && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 flex-shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="share-plan-modal-title"
                className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight"
              >
                Share Plan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                Send a copy of &ldquo;{plan.name}&rdquo; to another user.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close share plan modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Plan Summary */}
          <div className="px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
              <span className="font-bold text-slate-900 dark:text-white truncate">{plan.name}</span>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 flex-shrink-0">
              {plan.day_count}d · {plan.exercise_count} ex
            </span>
          </div>

          {/* Coach Quick Client Roster Picker */}
          {isCoach && coachClients.length > 0 && (
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                Quick Pick from Client Roster
              </label>
              <select
                value={
                  coachClients.some(
                    (c) => (c.email || '').toLowerCase() === recipientEmail.trim().toLowerCase()
                  )
                    ? recipientEmail.trim()
                    : ''
                }
                onChange={(e) => {
                  if (e.target.value) {
                    setRecipientEmail(e.target.value)
                    setError(null)
                  }
                }}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-white focus:border-emerald-500 outline-none"
              >
                <option value="">-- Select a client (optional) --</option>
                {coachClients
                  .filter((c) => Boolean(c.email))
                  .map((c) => (
                    <option key={c.client_id} value={c.email || ''}>
                      {c.display_name ? `${c.display_name} (${c.email})` : c.email}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {/* Recipient Email Input */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1.5 flex items-center gap-1.5">
              <Mail className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Recipient Email *
            </label>
            <input
              type="email"
              required
              value={recipientEmail}
              onChange={(e) => {
                setRecipientEmail(e.target.value)
                setError(null)
              }}
              placeholder="teammate@example.com"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:bg-white dark:focus:bg-slate-700 focus:border-emerald-500 outline-none transition-all"
            />
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            A copy will be added to their <strong>Saved Plans</strong> (without changing their
            current active week) and they will receive a notification.
          </p>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !recipientEmail.trim()}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold shadow-md shadow-indigo-600/20 transition-all"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Sharing...' : 'Share Plan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
