export type YouTubeThumbnailQuality = 'mqdefault' | 'hqdefault' | 'sddefault' | 'maxresdefault'

export interface ExerciseMediaSource {
  youtube_url?: string | null
  thumbnail_url?: string | null
  image_url?: string | null
}

export interface ResolvedExerciseThumbnail {
  src: string
  fallbackSrc?: string | null
  source: 'custom' | 'youtube'
  videoId?: string
}

const YOUTUBE_VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
])

const YOUTU_BE_HOSTS = new Set(['youtu.be', 'www.youtu.be'])

function isValidYouTubeVideoId(candidate: string | null | undefined): candidate is string {
  return Boolean(candidate && YOUTUBE_VIDEO_ID_REGEX.test(candidate))
}

function normalizeUrlCandidate(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed
  }
  return trimmed
}

/**
 * Extracts a validated 11-character YouTube video ID from standard YouTube URLs:
 * - youtube.com/watch?v=<id> (www, m, music)
 * - youtu.be/<id>
 * - youtube.com/shorts/<id>
 * - youtube.com/embed/<id> (including youtube-nocookie.com)
 * - youtube.com/live/<id>
 * - youtube.com/v/<id>
 */
export function extractYouTubeVideoId(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  const trimmed = normalizeUrlCandidate(rawUrl)
  if (!trimmed) return null

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null
  }

  const host = parsed.hostname.toLowerCase()
  const pathSegments = parsed.pathname.split('/').filter(Boolean)

  if (YOUTU_BE_HOSTS.has(host)) {
    const candidate = pathSegments[0]
    return isValidYouTubeVideoId(candidate) ? candidate : null
  }

  if (!YOUTUBE_HOSTS.has(host)) {
    return null
  }

  // Standard watch URL: /watch?v=<id>
  if (pathSegments[0] === 'watch') {
    const candidate = parsed.searchParams.get('v')
    return isValidYouTubeVideoId(candidate) ? candidate : null
  }

  // Path-based formats: /shorts/<id>, /embed/<id>, /live/<id>, /v/<id>
  if (
    pathSegments.length >= 2 &&
    (pathSegments[0] === 'shorts' ||
      pathSegments[0] === 'embed' ||
      pathSegments[0] === 'live' ||
      pathSegments[0] === 'v')
  ) {
    const candidate = pathSegments[1]
    return isValidYouTubeVideoId(candidate) ? candidate : null
  }

  return null
}

/**
 * Builds a YouTube CDN thumbnail URL from either a YouTube URL or a raw 11-char video ID.
 * Defaults to `mqdefault` (320x180, true 16:9, no black letterbox bars).
 */
export function getYouTubeThumbnailUrl(
  urlOrId: string | null | undefined,
  quality: YouTubeThumbnailQuality = 'mqdefault'
): string | null {
  if (!urlOrId || typeof urlOrId !== 'string') return null
  const trimmed = urlOrId.trim()
  if (!trimmed) return null

  const videoId = isValidYouTubeVideoId(trimmed)
    ? trimmed
    : extractYouTubeVideoId(trimmed)

  if (!videoId) return null
  return `https://i.ytimg.com/vi/${videoId}/${quality}.jpg`
}

/**
 * Forward-compatible thumbnail resolver following ADR-0001 priority cascade:
 * 1. Custom `thumbnail_url` (Phase 2)
 * 2. Custom `image_url` (Phase 2)
 * 3. YouTube CDN `mqdefault.jpg` with `hqdefault.jpg` fallback (Phase 1)
 * 4. `null` (caller renders fallback placeholder)
 */
export function resolveExerciseThumbnail(
  media: ExerciseMediaSource,
  youtubeQuality: YouTubeThumbnailQuality = 'mqdefault'
): ResolvedExerciseThumbnail | null {
  const customThumb = media.thumbnail_url?.trim()
  if (customThumb) {
    return {
      src: customThumb,
      fallbackSrc: media.image_url?.trim() || null,
      source: 'custom',
    }
  }

  const customImage = media.image_url?.trim()
  if (customImage) {
    return {
      src: customImage,
      fallbackSrc: null,
      source: 'custom',
    }
  }

  const videoId = extractYouTubeVideoId(media.youtube_url)
  if (videoId) {
    const primary = `https://i.ytimg.com/vi/${videoId}/${youtubeQuality}.jpg`
    const fallback =
      youtubeQuality === 'hqdefault'
        ? null
        : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
    return {
      src: primary,
      fallbackSrc: fallback,
      source: 'youtube',
      videoId,
    }
  }

  return null
}
