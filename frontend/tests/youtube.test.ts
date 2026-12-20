import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  extractYouTubeVideoId,
  getYouTubeThumbnailUrl,
  resolveExerciseThumbnail,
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
