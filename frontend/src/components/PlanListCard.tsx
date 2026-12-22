import {
  Activity,
  BookmarkPlus,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  Layers,
  Link2,
  Loader2,
  Share2,
  Trash2,
  Users,
  Zap,
} from 'lucide-react'
import { buildDayBlocks, formatRestSeconds } from '../lib/supersets'
import { toSupersetAdapters, type BuilderDay } from '../lib/planBuilder'

export interface PlanListCardProps {
  title: string
  description?: string | null
  splitType: string
  isActive: boolean
  isNotSaved: boolean
  effectiveDate?: string | null
  planStatus?: 'generated' | 'active' | 'completed'
  assignedBy?: string | null
  dayCount: number
  exerciseCount: number
  loggedCount?: number
  updatedAt?: string | null
  isExpanded: boolean
  loadingDetails?: boolean
  days?: BuilderDay[] | null
  isCoach?: boolean
  canSaveMore?: boolean
  rollingOver?: boolean
  onToggleExpand: () => void
  onShare: () => void
  onEdit: () => void
  onDelete: () => void
  onSetActive?: () => void
  onQuickSave?: () => void
  onRollover?: () => void
  onAssignToClient?: () => void
}

function formatSplit(splitType: string): string {
  return splitType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function formatUpdatedDate(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function PlanListCard({
  title,
  description,
  splitType,
  isActive,
  isNotSaved,
  effectiveDate,
  planStatus,
  assignedBy,
  dayCount,
  exerciseCount,
  loggedCount,
  updatedAt,
  isExpanded,
  loadingDetails = false,
  days,
  isCoach = false,
  canSaveMore = true,
  rollingOver = false,
  onToggleExpand,
  onShare,
  onEdit,
  onDelete,
  onSetActive,
  onQuickSave,
  onRollover,
  onAssignToClient,
}: PlanListCardProps) {
  const formattedUpdated = formatUpdatedDate(updatedAt)

  return (
    <div
      className={`rounded-2xl border transition-all overflow-hidden shadow-xs ${
        isActive
          ? 'bg-white dark:bg-slate-900 border-emerald-300/90 dark:border-emerald-700/80 ring-1 ring-emerald-500/15'
          : 'bg-white dark:bg-slate-900 border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
      }`}
    >
      {/* Collapsible Plan Header */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={isExpanded}
        onClick={onToggleExpand}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onToggleExpand()
          }
        }}
        className={`px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer select-none transition-colors ${
          isActive
            ? 'bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30'
            : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
        }`}
      >
        {/* Left: Chevron, Title, Badges & Metadata */}
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span className="mt-0.5 p-1 rounded-lg text-slate-400 dark:text-slate-500 flex-shrink-0">
            {isExpanded ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
          </span>

          <div className="min-w-0 flex-1 space-y-1.5">
            {/* Title + Status Labels */}
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                {title}
              </h3>

              {isActive && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-emerald-100 dark:bg-emerald-950/90 text-emerald-800 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-700">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  {planStatus === 'completed' ? 'Active · Done' : 'Active'}
                </span>
              )}

              {isNotSaved && (
                <span
                  title="This plan is not saved in your personal collection yet"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
                >
                  Not Saved
                </span>
              )}

              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                {formatSplit(splitType)}
              </span>
            </div>

            {/* Metadata Line */}
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-xs text-slate-500 dark:text-slate-400">
              {effectiveDate && (
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                  <Calendar className="w-3.5 h-3.5" />
                  Effective: {effectiveDate}
                </span>
              )}

              <span className="inline-flex items-center gap-1 font-medium">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                {dayCount} {dayCount === 1 ? 'day' : 'days'} · {exerciseCount}{' '}
                {exerciseCount === 1 ? 'exercise' : 'exercises'}
              </span>

              {isActive && typeof loggedCount === 'number' && exerciseCount > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                  {loggedCount}/{exerciseCount} logged
                </span>
              )}

              {assignedBy && (
                <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                  Shared by {assignedBy}
                </span>
              )}

              {!effectiveDate && formattedUpdated && (
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  Updated {formattedUpdated}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right: Primary Pill Action + Share / Edit / Delete Icons */}
        <div
          className="flex items-center gap-1.5 pl-8 sm:pl-0 flex-shrink-0 self-end sm:self-center"
          onClick={(e) => e.stopPropagation()}
        >
          {!isActive && onSetActive && (
            <button
              type="button"
              onClick={onSetActive}
              title="Set this plan as your active weekly plan"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-600 text-emerald-700 dark:text-emerald-300 hover:text-white border border-emerald-200 dark:border-emerald-800 hover:border-emerald-600 transition-all mr-1"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>Set Active</span>
            </button>
          )}

          {isNotSaved && onQuickSave && (
            <button
              type="button"
              onClick={onQuickSave}
              disabled={!canSaveMore}
              title={
                canSaveMore
                  ? 'Save a copy of this plan to your collection'
                  : 'Saved plan limit reached — delete an existing saved plan first'
              }
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-600 disabled:opacity-45 text-amber-800 dark:text-amber-300 hover:text-white border border-amber-200 dark:border-amber-800 hover:border-amber-600 transition-all mr-1"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
          )}

          <button
            type="button"
            onClick={onShare}
            title="Share plan (coming soon)"
            aria-label={`Share ${title}`}
            className="p-2 rounded-xl text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors"
          >
            <Share2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onEdit}
            title={`Edit ${title}`}
            aria-label={`Edit ${title}`}
            className="p-2 rounded-xl text-slate-500 dark:text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
          >
            <Edit3 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onDelete}
            title={`Delete ${title}`}
            aria-label={`Delete ${title}`}
            className="p-2 rounded-xl text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Collapsible Body: Days & Exercises Read-Only Preview */}
      {isExpanded && (
        <div className="border-t border-slate-100 dark:border-slate-800 px-4 sm:px-5 py-4 space-y-4 bg-slate-50/40 dark:bg-slate-950/30">
          {description && (
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {description}
            </p>
          )}

          {loadingDetails ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600 dark:text-emerald-400" />
              Loading plan schedule...
            </div>
          ) : !days || days.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-500 dark:text-slate-400">
              No exercises scheduled in this plan yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {days.map((day) => {
                const blocks = buildDayBlocks(toSupersetAdapters(day.exercises))
                return (
                  <div
                    key={day.dayIndex}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-1.5 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 font-mono text-[10px] font-extrabold">
                          D{day.dayIndex}
                        </span>
                        <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                          {day.dayLabel}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 flex-shrink-0">
                        {day.exercises.length} ex
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {blocks.map((block) => {
                        if (block.type === 'single') {
                          const ex = block.exercise.raw
                          const isCardio = ex.exerciseType === 'cardio'
                          const restLabel = formatRestSeconds(ex.restSeconds)
                          const isLogged = Boolean(ex.actualLog) || ex.status === 'completed'

                          return (
                            <div
                              key={ex.tempId}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="font-mono text-[10px] text-slate-400 w-4 flex-shrink-0">
                                  {block.slotNumber}.
                                </span>
                                {isCardio && (
                                  <Activity className="w-3 h-3 text-orange-500 flex-shrink-0" />
                                )}
                                <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                                  {ex.exerciseName}
                                </span>
                                {isLogged && (
                                  <CheckCircle2 className="w-3 h-3 text-emerald-500 flex-shrink-0" />
                                )}
                              </div>
                              <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 flex-shrink-0">
                                {isCardio ? (
                                  <span>
                                    {ex.targetDurationMinutes ? `${ex.targetDurationMinutes}m` : 'Cardio'}
                                    {ex.targetIntensity ? ` · ${ex.targetIntensity}` : ''}
                                  </span>
                                ) : (
                                  <span>
                                    {ex.targetSets}×{ex.targetReps}
                                    {ex.targetWeightKg ? ` · ${ex.targetWeightKg}kg` : ''}
                                  </span>
                                )}
                                {restLabel && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                                    <Clock className="w-2.5 h-2.5" />
                                    {restLabel}
                                  </span>
                                )}
                              </div>
                            </div>
                          )
                        }

                        return (
                          <div
                            key={block.groupId}
                            className="pl-2 border-l-2 border-indigo-400 dark:border-indigo-500 space-y-1 py-0.5"
                          >
                            {block.exercises.map((member) => {
                              const ex = member.exercise.raw
                              const isCardio = ex.exerciseType === 'cardio'
                              const isLogged = Boolean(ex.actualLog) || ex.status === 'completed'
                              return (
                                <div
                                  key={ex.tempId}
                                  className="flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] font-bold text-indigo-600 dark:text-indigo-400 flex-shrink-0">
                                      <Link2 className="w-2.5 h-2.5" />
                                      {member.subLabel}
                                    </span>
                                    <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                                      {ex.exerciseName}
                                    </span>
                                    {isLogged && (
                                      <CheckCircle2 className="w-3 h-3 text-emerald-500 flex-shrink-0" />
                                    )}
                                  </div>
                                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 flex-shrink-0">
                                    {isCardio
                                      ? `${ex.targetDurationMinutes || 20}m`
                                      : `${ex.targetSets}×${ex.targetReps}${
                                          ex.targetWeightKg ? ` · ${ex.targetWeightKg}kg` : ''
                                        }`}
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Expanded Footer Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
            {isActive && onRollover && (
              <button
                type="button"
                disabled={rollingOver}
                onClick={onRollover}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors"
              >
                <Copy className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                {rollingOver ? 'Rolling Over...' : 'Roll Over to Next Week'}
              </button>
            )}

            {isCoach && !isNotSaved && onAssignToClient && (
              <button
                type="button"
                onClick={onAssignToClient}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition-colors"
              >
                <Users className="w-3.5 h-3.5" />
                Assign to Client
              </button>
            )}

            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold bg-slate-900 dark:bg-emerald-600 hover:bg-emerald-600 dark:hover:bg-emerald-500 text-white transition-colors"
            >
              <Edit3 className="w-3.5 h-3.5" />
              Edit Plan
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
