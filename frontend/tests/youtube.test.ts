import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
  isSafeExternalHttpUrl,
  isYouTubeShortsUrl,
  parseYouTubeStartSeconds,
  resolveExerciseThumbnail,
  resolveYouTubeEmbed,
} from '../src/lib/youtube.ts'

describe('extractYouTubeVideoId', () => {
  it('extracts video ID from standard youtube.com watch URLs', () => {
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/watch?v=rT7DgCr-3pg'),
      'rT7DgCr-3pg'
    )
    assert.equal(
      extractYouTubeVideoId('https://youtube.com/watch?v=8iPEnn-ltC8&t=42s&list=PL12345'),
      '8iPEnn-ltC8'
    )
    assert.equal(
      extractYouTubeVideoId('https://m.youtube.com/watch?v=2yjwXTZQDDI&feature=share'),
      '2yjwXTZQDDI'
    )
    assert.equal(
      extractYouTubeVideoId('https://music.youtube.com/watch?v=3VcKaXpzqRo'),
      '3VcKaXpzqRo'
    )
  })

  it('extracts video ID from youtu.be, shorts, embed, live, and nocookie URLs', () => {
    assert.equal(extractYouTubeVideoId('https://youtu.be/bEv6CCg2BC8'), 'bEv6CCg2BC8')
    assert.equal(
      extractYouTubeVideoId('https://youtu.be/JCXUYuzwNrM?si=abc123&t=15'),
      'JCXUYuzwNrM'
    )
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/shorts/FWJR5Ve8gkQ?feature=share'),
      'FWJR5Ve8gkQ'
    )
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/embed/eGo4IYlbE5g'),
      'eGo4IYlbE5g'
    )
    assert.equal(
      extractYouTubeVideoId('https://www.youtube-nocookie.com/embed/2-LAMcpzODU?rel=0'),
      '2-LAMcpzODU'
    )
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/live/ykJmrZ5v0Oo'),
      'ykJmrZ5v0Oo'
    )
    assert.equal(
      extractYouTubeVideoId('  https://www.youtube.com/v/rT7DgCr-3pg  '),
      'rT7DgCr-3pg'
    )
  })

  it('rejects non-YouTube domains, spoofed hosts, invalid IDs, and unsafe protocols', () => {
    assert.equal(extractYouTubeVideoId(null), null)
    assert.equal(extractYouTubeVideoId(undefined), null)
    assert.equal(extractYouTubeVideoId(''), null)
    assert.equal(extractYouTubeVideoId('   '), null)
    assert.equal(extractYouTubeVideoId('not a url'), null)
    assert.equal(extractYouTubeVideoId('https://vimeo.com/123456789'), null)
    assert.equal(extractYouTubeVideoId('https://www.instagram.com/reel/rT7DgCr-3pg/'), null)
    assert.equal(
      extractYouTubeVideoId('https://evil-youtube.com/watch?v=rT7DgCr-3pg'),
      null
    )
    assert.equal(
      extractYouTubeVideoId('https://example.com/?v=rT7DgCr-3pg'),
      null
    )
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/watch?v=short'),
      null
    )
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/watch?v=toolongvideoid123'),
      null
    )
    assert.equal(
      extractYouTubeVideoId('javascript:alert(1)//youtube.com/watch?v=rT7DgCr-3pg'),
      null
    )
    assert.equal(
      extractYouTubeVideoId('https://www.youtube.com/@SomeFitnessChannel'),
      null
    )
  })
})

describe('getYouTubeThumbnailUrl', () => {
  it('returns mqdefault by default and supports all quality tiers', () => {
    assert.equal(
      getYouTubeThumbnailUrl('https://www.youtube.com/watch?v=rT7DgCr-3pg'),
      'https://i.ytimg.com/vi/rT7DgCr-3pg/mqdefault.jpg'
    )
    assert.equal(
      getYouTubeThumbnailUrl('https://youtu.be/rT7DgCr-3pg', 'hqdefault'),
      'https://i.ytimg.com/vi/rT7DgCr-3pg/hqdefault.jpg'
    )
    assert.equal(
      getYouTubeThumbnailUrl('rT7DgCr-3pg', 'maxresdefault'),
      'https://i.ytimg.com/vi/rT7DgCr-3pg/maxresdefault.jpg'
    )
    assert.equal(getYouTubeThumbnailUrl('https://example.com/video'), null)
    assert.equal(getYouTubeThumbnailUrl(null), null)
  })
})

describe('resolveExerciseThumbnail', () => {
  it('prefers custom thumbnail_url > image_url > youtube_url > null', () => {
    const customThumb = resolveExerciseThumbnail({
      thumbnail_url: 'https://storage.googleapis.com/bucket/thumb.webp',
      image_url: 'https://storage.googleapis.com/bucket/full.webp',
      youtube_url: 'https://www.youtube.com/watch?v=rT7DgCr-3pg',
    })
    assert.deepEqual(customThumb, {
      src: 'https://storage.googleapis.com/bucket/thumb.webp',
      fallbackSrc: 'https://storage.googleapis.com/bucket/full.webp',
      source: 'custom',
    })

    const customImage = resolveExerciseThumbnail({
      thumbnail_url: null,
      image_url: 'https://storage.googleapis.com/bucket/full.webp',
      youtube_url: 'https://www.youtube.com/watch?v=rT7DgCr-3pg',
    })
    assert.deepEqual(customImage, {
      src: 'https://storage.googleapis.com/bucket/full.webp',
      fallbackSrc: null,
      source: 'custom',
    })

    const youtube = resolveExerciseThumbnail({
      youtube_url: 'https://www.youtube.com/watch?v=rT7DgCr-3pg',
    })
    assert.deepEqual(youtube, {
      src: 'https://i.ytimg.com/vi/rT7DgCr-3pg/mqdefault.jpg',
      fallbackSrc: 'https://i.ytimg.com/vi/rT7DgCr-3pg/hqdefault.jpg',
      source: 'youtube',
      videoId: 'rT7DgCr-3pg',
    })

    const none = resolveExerciseThumbnail({
      youtube_url: 'https://example.com/not-youtube',
    })
    assert.equal(none, null)
  })
})

describe('parseYouTubeStartSeconds', () => {
  it('parses integer, suffixed, HMS, start, and hash timestamps', () => {
    assert.equal(
      parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg&t=42'),
      42
    )
    assert.equal(
      parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg&t=42s'),
      42
    )
    assert.equal(
      parseYouTubeStartSeconds('https://youtu.be/rT7DgCr-3pg?t=1m30s'),
      90
    )
    assert.equal(
      parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg&t=1h2m3s'),
      3723
    )
    assert.equal(
      parseYouTubeStartSeconds('https://www.youtube.com/embed/rT7DgCr-3pg?start=75'),
      75
    )
    assert.equal(
      parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg#t=2m5s'),
      125
    )
  })

  it('returns null for missing, zero, or invalid timestamps', () => {
    assert.equal(parseYouTubeStartSeconds(null), null)
    assert.equal(parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg'), null)
    assert.equal(parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg&t=0s'), null)
    assert.equal(parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg&t=-10'), null)
    assert.equal(parseYouTubeStartSeconds('https://www.youtube.com/watch?v=rT7DgCr-3pg&t=abc'), null)
  })
})

describe('isYouTubeShortsUrl', () => {
  it('detects valid YouTube Shorts links and rejects non-shorts or spoofed domains', () => {
    assert.equal(
      isYouTubeShortsUrl('https://www.youtube.com/shorts/FWJR5Ve8gkQ?feature=share'),
      true
    )
    assert.equal(isYouTubeShortsUrl('https://m.youtube.com/shorts/FWJR5Ve8gkQ'), true)
    assert.equal(isYouTubeShortsUrl('https://www.youtube.com/watch?v=FWJR5Ve8gkQ'), false)
    assert.equal(isYouTubeShortsUrl('https://youtu.be/FWJR5Ve8gkQ'), false)
    assert.equal(isYouTubeShortsUrl('https://evil-youtube.com/shorts/FWJR5Ve8gkQ'), false)
    assert.equal(isYouTubeShortsUrl('https://www.youtube.com/shorts/short'), false)
  })
})

describe('isSafeExternalHttpUrl', () => {
  it('allows http/https URLs and rejects unsafe schemes', () => {
    assert.equal(isSafeExternalHttpUrl('https://vimeo.com/123456'), true)
    assert.equal(isSafeExternalHttpUrl('http://example.com/guide'), true)
    assert.equal(isSafeExternalHttpUrl('javascript:alert(1)'), false)
    assert.equal(isSafeExternalHttpUrl('data:text/html,<script>alert(1)</script>'), false)
    assert.equal(isSafeExternalHttpUrl('not a url'), false)
    assert.equal(isSafeExternalHttpUrl(null), false)
  })
})

describe('resolveYouTubeEmbed', () => {
  it('builds privacy-enhanced youtube-nocookie embed URL with optional autoplay and start time', () => {
    const standard = resolveYouTubeEmbed('https://www.youtube.com/watch?v=rT7DgCr-3pg&t=1m15s')
    assert.deepEqual(standard, {
      videoId: 'rT7DgCr-3pg',
      embedUrl:
        'https://www.youtube-nocookie.com/embed/rT7DgCr-3pg?rel=0&playsinline=1&modestbranding=1&start=75',
      watchUrl: 'https://www.youtube.com/watch?v=rT7DgCr-3pg&t=75s',
      isShorts: false,
      startSeconds: 75,
    })

    const autoplayShorts = resolveYouTubeEmbed(
      'https://www.youtube.com/shorts/FWJR5Ve8gkQ?feature=share',
      { autoplay: true }
    )
    assert.deepEqual(autoplayShorts, {
      videoId: 'FWJR5Ve8gkQ',
      embedUrl:
        'https://www.youtube-nocookie.com/embed/FWJR5Ve8gkQ?rel=0&playsinline=1&modestbranding=1&autoplay=1',
      watchUrl: 'https://www.youtube.com/shorts/FWJR5Ve8gkQ',
      isShorts: true,
      startSeconds: null,
    })
  })

  it('returns null for non-YouTube or invalid URLs', () => {
    assert.equal(resolveYouTubeEmbed('https://vimeo.com/123456789'), null)
    assert.equal(resolveYouTubeEmbed('javascript:alert(1)'), null)
    assert.equal(resolveYouTubeEmbed(null), null)
  })
})
