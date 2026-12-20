import { useEffect, useState } from 'react'
import { Activity, Dumbbell, ExternalLink, Play } from 'lucide-react'
import { resolveExerciseThumbnail } from '../lib/youtube'

interface ExerciseThumbnailProps {
  name: string
  exerciseType?: string
  muscleGroup?: string | null
  youtubeUrl?: string | null
  thumbnailUrl?: string | null
  imageUrl?: string | null
  variant?: 'card' | 'compact'
  showPlayOverlay?: boolean
  className?: string
  onBroken?: () => void
}

const MUSCLE_GRADIENTS: Record<string, string> = {
  chest: 'from-emerald-500/15 via-teal-500/10 to-slate-100 dark:from-emerald-950/80 dark:via-slate-900 dark:to-slate-900',
  back: 'from-sky-500/15 via-blue-500/10 to-slate-100 dark:from-sky-950/80 dark:via-slate-900 dark:to-slate-900',
  shoulders: 'from-amber-500/15 via-orange-500/10 to-slate-100 dark:from-amber-950/70 dark:via-slate-900 dark:to-slate-900',
  legs: 'from-violet-500/15 via-indigo-500/10 to-slate-100 dark:from-violet-950/80 dark:via-slate-900 dark:to-slate-900',
  arms: 'from-rose-500/15 via-pink-500/10 to-slate-100 dark:from-rose-950/75 dark:via-slate-900 dark:to-slate-900',
  core: 'from-cyan-500/15 via-emerald-500/10 to-slate-100 dark:from-cyan-950/80 dark:via-slate-900 dark:to-slate-900',
  full_body: 'from-emerald-500/15 via-indigo-500/10 to-slate-100 dark:from-emerald-950/80 dark:via-slate-900 dark:to-slate-900',
  cardio: 'from-orange-500/20 via-rose-500/10 to-slate-100 dark:from-orange-950/80 dark:via-slate-900 dark:to-slate-900',
}

type LoadStage = 'primary' | 'fallback' | 'failed'

export function ExerciseThumbnail({
  name,
  exerciseType,
  muscleGroup,
  youtubeUrl,
  thumbnailUrl,
  imageUrl,
  variant = 'card',
  showPlayOverlay = true,
  className = '',
  onBroken,
}: ExerciseThumbnailProps) {
  const resolved = resolveExerciseThumbnail({
    youtube_url: youtubeUrl,
    thumbnail_url: thumbnailUrl,
    image_url: imageUrl,
  })

  const [stage, setStage] = useState<LoadStage>('primary')

  useEffect(() => {
    setStage('primary')
  }, [resolved?.src, resolved?.fallbackSrc])

  const activeSrc =
    !resolved || stage === 'failed'
      ? null
      : stage === 'fallback'
      ? resolved.fallbackSrc || null
      : resolved.src

  const handleFailure = () => {
    if (stage === 'primary' && resolved?.fallbackSrc) {
      setStage('fallback')
    } else {
      setStage('failed')
      onBroken?.()
    }
  }

  const handleLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    // YouTube returns a 120x90 gray placeholder image with HTTP 200 for deleted/private videos
    if (
      resolved?.source === 'youtube' &&
      e.currentTarget.naturalWidth <= 120 &&
      e.currentTarget.naturalHeight <= 90
    ) {
      handleFailure()
    }
  }

  const hasNonYouTubeLink = Boolean(youtubeUrl?.trim() && !resolved)
  const isCardio = exerciseType?.toLowerCase() === 'cardio'
  const gradientClass =
    (isCardio ? MUSCLE_GRADIENTS.cardio : MUSCLE_GRADIENTS[muscleGroup || '']) ||
    'from-slate-200/80 via-slate-100 to-slate-50 dark:from-slate-800 dark:via-slate-900 dark:to-slate-900'

  if (variant === 'compact') {
    if (!activeSrc) {
      return null
    }

    return (
      <div
        className={`relative w-16 h-10 sm:w-20 sm:h-11 rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-800 border border-slate-200/90 dark:border-slate-700/90 flex-shrink-0 group/thumb ${className}`}
      >
        <img
          src={activeSrc}
          alt={`${name} form tutorial thumbnail`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={handleFailure}
          onLoad={handleLoad}
          className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-200"
        />
        {showPlayOverlay && (
          <div className="absolute inset-0 bg-slate-950/25 group-hover/thumb:bg-slate-950/40 transition-colors flex items-center justify-center">
            <span className="w-5 h-5 rounded-full bg-red-600/90 text-white flex items-center justify-center shadow-sm">
              <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
            </span>
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden bg-slate-100 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-800 ${className}`}
    >
      {activeSrc ? (
        <>
          <img
            src={activeSrc}
            alt={`${name} form tutorial thumbnail`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={handleFailure}
            onLoad={handleLoad}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
          {showPlayOverlay && youtubeUrl && (
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/55 via-slate-950/10 to-transparent flex items-center justify-center opacity-90 group-hover:opacity-100 transition-opacity">
              <span className="w-11 h-11 rounded-full bg-slate-950/75 group-hover:bg-red-600 text-white flex items-center justify-center shadow-lg backdrop-blur-sm transition-all group-hover:scale-110">
                <Play className="w-5 h-5 fill-current ml-0.5" />
              </span>
            </div>
          )}
        </>
      ) : (
        <div
          className={`w-full h-full bg-gradient-to-br ${gradientClass} flex flex-col items-center justify-center gap-2 px-4 text-center`}
        >
          <div className="p-2.5 rounded-2xl bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-700/70 text-slate-500 dark:text-slate-400 shadow-sm">
            {hasNonYouTubeLink ? (
              <ExternalLink className="w-5 h-5" />
            ) : isCardio ? (
              <Activity className="w-5 h-5 text-orange-500 dark:text-orange-400" />
            ) : (
              <Dumbbell className="w-5 h-5" />
            )}
          </div>
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
            {hasNonYouTubeLink ? 'External tutorial link' : 'No form video yet'}
          </span>
        </div>
      )}
    </div>
  )
}
