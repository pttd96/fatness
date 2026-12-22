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

export interface ResolvedYouTubeEmbed {
  videoId: string
  embedUrl: string
  watchUrl: string
  isShorts: boolean
  startSeconds: number | null
}

export interface ResolveYouTubeEmbedOptions {
  autoplay?: boolean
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

function parseTimestampToken(raw: string | null | undefined): number | null {
  if (!raw) return null
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return null

  // Pure integer seconds (e.g. "42" or "90s")
  if (/^\d+s?$/.test(trimmed)) {
    const secs = parseInt(trimmed.replace(/s$/, ''), 10)
    return secs > 0 ? secs : null
  }

  // HMS notation (e.g. "1h2m3s", "1m30s", "2m")
  const hmsMatch = trimmed.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/)
  if (hmsMatch && (hmsMatch[1] || hmsMatch[2] || hmsMatch[3])) {
    const hours = hmsMatch[1] ? parseInt(hmsMatch[1], 10) : 0
    const minutes = hmsMatch[2] ? parseInt(hmsMatch[2], 10) : 0
    const seconds = hmsMatch[3] ? parseInt(hmsMatch[3], 10) : 0
    const total = hours * 3600 + minutes * 60 + seconds
    return total > 0 ? total : null
  }

  return null
}

/**
 * Parses an optional start timestamp (in seconds) from a YouTube URL.
 * Supports `?t=42`, `?t=42s`, `?t=1m30s`, `?t=1h2m3s`, `?start=90`, and `#t=42s`.
 */
export function parseYouTubeStartSeconds(rawUrl: string | null | undefined): number | null {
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

  const fromQuery =
    parseTimestampToken(parsed.searchParams.get('start')) ??
    parseTimestampToken(parsed.searchParams.get('t'))
  if (fromQuery !== null) {
    return fromQuery
  }

  if (parsed.hash) {
    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''))
    const fromHash =
      parseTimestampToken(hashParams.get('start')) ??
      parseTimestampToken(hashParams.get('t'))
    if (fromHash !== null) {
      return fromHash
    }
  }

  return null
}

/**
 * Returns true if the URL is a valid YouTube Shorts link (`/shorts/<11-char-id>`).
 */
export function isYouTubeShortsUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = normalizeUrlCandidate(rawUrl)
  if (!trimmed) return false

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false
  }

  const host = parsed.hostname.toLowerCase()
  if (!YOUTUBE_HOSTS.has(host)) {
    return false
  }

  const pathSegments = parsed.pathname.split('/').filter(Boolean)
  return pathSegments.length >= 2 && pathSegments[0] === 'shorts' && isValidYouTubeVideoId(pathSegments[1])
}

/**
 * Validates that an external link uses an explicit `http:` or `https:` protocol.
 */
export function isSafeExternalHttpUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed) return false

  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Resolves a validated privacy-enhanced YouTube embed URL (`youtube-nocookie.com`)
 * along with metadata for player layout (Shorts vs widescreen) and safe external watch fallback.
 */
export function resolveYouTubeEmbed(
  rawUrl: string | null | undefined,
  options: ResolveYouTubeEmbedOptions = {}
): ResolvedYouTubeEmbed | null {
  const videoId = extractYouTubeVideoId(rawUrl)
  if (!videoId) return null

  const isShorts = isYouTubeShortsUrl(rawUrl)
  const startSeconds = parseYouTubeStartSeconds(rawUrl)

  const params = new URLSearchParams({
    rel: '0',
    playsinline: '1',
    modestbranding: '1',
  })

  if (options.autoplay) {
    params.set('autoplay', '1')
  }

  if (startSeconds !== null) {
    params.set('start', String(startSeconds))
  }

  const embedUrl = `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`
  const watchUrl = isShorts
    ? `https://www.youtube.com/shorts/${videoId}`
    : startSeconds !== null
    ? `https://www.youtube.com/watch?v=${videoId}&t=${startSeconds}s`
    : `https://www.youtube.com/watch?v=${videoId}`

  return {
    videoId,
    embedUrl,
    watchUrl,
    isShorts,
    startSeconds,
  }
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
