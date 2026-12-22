import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  AlertCircle,
  Dumbbell,
  Edit2,
  ExternalLink,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react'
import { useExerciseDetail } from '../hooks/useExerciseDetail'
import { YouTubeEmbedPlayer } from './YouTubeEmbedPlayer'
import type { Exercise } from '../types'

interface ExerciseDetailModalProps {
  exerciseId: string | null
  initialExercise?: Partial<Exercise> | null
  autoplay?: boolean
  onClose: () => void
  onEdit?: (exercise: Exercise) => void
}

export function ExerciseDetailModal({
  exerciseId,
  initialExercise,
  autoplay = false,
  onClose,
  onEdit,
}: ExerciseDetailModalProps) {
  const { exercise, hasFullRecord, loading, error, refetch } = useExerciseDetail(
    exerciseId,
    initialExercise
  )

  useEffect(() => {
    if (!exerciseId) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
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
  }, [exerciseId, onClose])

  if (!exerciseId) return null

  const title = exercise?.name || 'Exercise Tutorial'
  const isCardio = exercise?.exercise_type === 'cardio'
  const muscleGroup = exercise?.muscle_group ?? null
  const canEdit = Boolean(onEdit && hasFullRecord && exercise?.id && exercise?.name)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="exercise-detail-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 sm:px-6 sm:py-5 bg-slate-50/80 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 flex-shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`p-2.5 rounded-2xl border flex-shrink-0 ${
                isCardio
                  ? 'bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-800'
                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
              }`}
            >
              {isCardio ? <Activity className="w-5 h-5" /> : <Dumbbell className="w-5 h-5" />}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                {isCardio && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-orange-800 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/60 px-2 py-0.5 rounded-md border border-orange-200 dark:border-orange-800">
                    <Activity className="w-3 h-3" />
                    Cardio
                  </span>
                )}
                {muscleGroup && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                    {muscleGroup.replace(/_/g, ' ')}
                  </span>
                )}
                {loading && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Syncing
                  </span>
                )}
              </div>

              <h2
                id="exercise-detail-modal-title"
                className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight truncate"
              >
                {title}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            <Link
              to={`/exercises/${exerciseId}`}
              target="_blank"
              rel="noopener noreferrer"
              title="Open exercise page in new tab"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Open page</span>
            </Link>

            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  onClose()
                  onEdit!(exercise as Exercise)
                }}
                title="Edit exercise"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 transition-colors"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Edit</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close exercise details"
              className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-5 sm:p-6 space-y-5 overflow-y-auto">
          {error && !exercise ? (
            <div className="rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 p-6 text-center space-y-3">
              <AlertCircle className="w-7 h-7 text-rose-500 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Could not load exercise
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">{error}</p>
              </div>
              <button
                type="button"
                onClick={refetch}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-emerald-600 text-white text-xs font-bold transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Try again
              </button>
            </div>
          ) : (
            <>
              <YouTubeEmbedPlayer
                title={title}
                youtubeUrl={exercise?.youtube_url}
                exerciseType={exercise?.exercise_type}
                muscleGroup={muscleGroup}
                autoplay={autoplay}
              />

              {error && (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-800 dark:text-amber-300">
                  <span>Showing cached details ({error}).</span>
                  <button
                    type="button"
                    onClick={refetch}
                    className="font-bold underline hover:no-underline flex-shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Movement Description */}
              <div className="space-y-1.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Movement Mechanics
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                  {exercise?.description ||
                    (loading
                      ? 'Loading movement cues and description...'
                      : 'Compound or isolation movement targeting primary muscle groups.')}
                </p>
              </div>

              {/* Pro Tip / Form Cues */}
              {exercise?.notes && (
                <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/70 text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  <span className="font-bold text-emerald-800 dark:text-emerald-400">
                    Pro Tip / Form Cues:{' '}
                  </span>
                  {exercise.notes}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
