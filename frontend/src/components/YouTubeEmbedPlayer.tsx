import { useEffect, useState } from 'react'
import { ExternalLink, Play, Smartphone, Youtube } from 'lucide-react'
import { isSafeExternalHttpUrl, resolveYouTubeEmbed } from '../lib/youtube'
import { ExerciseThumbnail } from './ExerciseThumbnail'

interface YouTubeEmbedPlayerProps {
  title: string
  youtubeUrl?: string | null
  exerciseType?: string
  muscleGroup?: string | null
  autoplay?: boolean
  className?: string
}

export function YouTubeEmbedPlayer({
  title,
  youtubeUrl,
  exerciseType,
  muscleGroup,
  autoplay = false,
  className = '',
}: YouTubeEmbedPlayerProps) {
  const embed = resolveYouTubeEmbed(youtubeUrl, { autoplay })
  const [isLoaded, setIsLoaded] = useState(false)

  useEffect(() => {
    setIsLoaded(false)
  }, [embed?.embedUrl])

  if (embed) {
    return (
      <div className={`space-y-2.5 ${className}`}>
        {/* Player Stage */}
        <div className="rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-sm">
          {embed.isShorts ? (
            <div className="w-full py-3 px-4 flex justify-center bg-gradient-to-b from-slate-900 to-slate-950">
              <div className="relative aspect-[9/16] w-full max-w-[330px] max-h-[65vh] min-h-[260px] rounded-xl overflow-hidden bg-black shadow-lg">
                {!isLoaded && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900 text-slate-400 animate-pulse">
                    <Play className="w-8 h-8 text-red-500/80" />
                    <span className="text-xs font-medium">Loading YouTube Short...</span>
                  </div>
                )}
                <iframe
                  key={embed.embedUrl}
                  src={embed.embedUrl}
                  title={`${title} — YouTube Shorts form tutorial`}
                  className="w-full h-full border-0 relative z-10"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  referrerPolicy="strict-origin-when-cross-origin"
                  allowFullScreen
                  onLoad={() => setIsLoaded(true)}
                />
              </div>
            </div>
          ) : (
            <div className="relative aspect-video w-full min-h-[200px] bg-black">
              {!isLoaded && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-900 text-slate-400 animate-pulse">
                  <Play className="w-9 h-9 text-red-500/80" />
                  <span className="text-xs font-medium">Loading YouTube video...</span>
                </div>
              )}
              <iframe
                key={embed.embedUrl}
                src={embed.embedUrl}
                title={`${title} — YouTube form tutorial`}
                className="w-full h-full border-0 relative z-10"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
                onLoad={() => setIsLoaded(true)}
              />
            </div>
          )}
        </div>

        {/* Fallback & Metadata Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-800 text-xs">
          <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
            {embed.isShorts && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/70">
                <Smartphone className="w-3 h-3" />
                Shorts
              </span>
            )}
            <span>Video restricted from embedding?</span>
          </div>
          <a
            href={embed.watchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-semibold text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 transition-colors"
          >
            <Youtube className="w-4 h-4" />
            Watch on YouTube
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    )
  }

  if (isSafeExternalHttpUrl(youtubeUrl)) {
    return (
      <div
        className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-6 text-center space-y-3 ${className}`}
      >
        <div className="w-11 h-11 rounded-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 shadow-xs">
          <ExternalLink className="w-5 h-5" />
        </div>
        <div className="space-y-1">
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            External tutorial link
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            This link is hosted outside YouTube and cannot be played inline.
          </p>
        </div>
        <a
          href={youtubeUrl!}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs transition-colors"
        >
          Open external tutorial
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    )
  }

  return (
    <div
      className={`rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 ${className}`}
    >
      <ExerciseThumbnail
        name={title}
        exerciseType={exerciseType}
        muscleGroup={muscleGroup}
        youtubeUrl={null}
        variant="card"
        showPlayOverlay={false}
        className="border-b-0"
      />
    </div>
  )
}
