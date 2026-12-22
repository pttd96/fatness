import { useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Check,
  Dumbbell,
  Link2,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { useExerciseDetail } from '../hooks/useExerciseDetail'
import { YouTubeEmbedPlayer } from '../components/YouTubeEmbedPlayer'

export function ExerciseDetail() {
  const { id } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  const autoplay = searchParams.get('autoplay') === '1'

  const { exercise, loading, error, refetch } = useExerciseDetail(id ?? null)
  const [copied, setCopied] = useState(false)

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  }

  const isCardio = exercise?.exercise_type === 'cardio'

  return (
    <div className="space-y-6 pb-20 max-w-4xl mx-auto">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to="/exercises"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 shadow-2xs transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Exercise Catalog
        </Link>

        {exercise && (
          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 shadow-2xs transition-colors"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span className="text-emerald-700 dark:text-emerald-400">Link copied</span>
              </>
            ) : (
              <>
                <Link2 className="w-3.5 h-3.5" />
                Copy link
              </>
            )}
          </button>
        )}
      </div>

      {/* Loading State */}
      {loading && !exercise ? (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-12 flex flex-col items-center justify-center gap-3 text-slate-500 dark:text-slate-400 shadow-xs">
          <Loader2 className="w-7 h-7 animate-spin text-emerald-600 dark:text-emerald-400" />
          <p className="text-sm font-medium">Loading exercise tutorial...</p>
        </div>
      ) : error && !exercise ? (
        /* Error / Not Found State */
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4 shadow-xs">
          <div className="w-12 h-12 rounded-2xl mx-auto bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 flex items-center justify-center text-rose-600 dark:text-rose-400">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
              Exercise not found
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">{error}</p>
          </div>
          <div className="flex items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={refetch}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Try again
            </button>
            <Link
              to="/exercises"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs transition-colors"
            >
              Browse Catalog
            </Link>
          </div>
        </div>
      ) : exercise ? (
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
          {/* Header */}
          <div className="p-6 sm:p-8 border-b border-slate-100 dark:border-slate-800 flex items-start gap-4">
            <div
              className={`p-3 rounded-2xl border flex-shrink-0 ${
                isCardio
                  ? 'bg-orange-50 dark:bg-orange-950/60 text-orange-600 dark:text-orange-400 border-orange-200 dark:border-orange-800'
                  : 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
              }`}
            >
              {isCardio ? <Activity className="w-6 h-6" /> : <Dumbbell className="w-6 h-6" />}
            </div>

            <div className="space-y-2 min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                {isCardio && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-orange-800 dark:text-orange-300 bg-orange-50 dark:bg-orange-950/60 px-2.5 py-0.5 rounded-md border border-orange-200 dark:border-orange-800">
                    <Activity className="w-3 h-3" />
                    Cardio
                  </span>
                )}
                {exercise.muscle_group && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                    {exercise.muscle_group.replace(/_/g, ' ')}
                  </span>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                {exercise.name}
              </h1>
            </div>
          </div>

          {/* Player & Details */}
          <div className="p-6 sm:p-8 space-y-6">
            <YouTubeEmbedPlayer
              title={exercise.name || 'Exercise'}
              youtubeUrl={exercise.youtube_url}
              exerciseType={exercise.exercise_type}
              muscleGroup={exercise.muscle_group}
              autoplay={autoplay}
            />

            <div className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Movement Mechanics
              </h2>
              <p className="text-sm sm:text-base text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                {exercise.description ||
                  'Compound or isolation movement targeting primary muscle groups.'}
              </p>
            </div>

            {exercise.notes && (
              <div className="p-4 sm:p-5 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/70 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                <span className="font-bold text-emerald-800 dark:text-emerald-400">
                  Pro Tip / Form Cues:{' '}
                </span>
                {exercise.notes}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
