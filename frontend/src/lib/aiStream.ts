import type { AiDoneEventPayload, AiPlanDraft, AiStreamEvent } from '../types/index.ts'

/**
 * Incremental Server-Sent Events (SSE) frame parser for `POST /ai/conversations/:id/messages`.
 * Handles arbitrary chunk boundaries, `\r\n` line endings, comments, and multi-line `data:` blocks.
 */
export class AiSseParser {
  private buffer = ''

  push(chunk: string): AiStreamEvent[] {
    if (!chunk) return []
    this.buffer += chunk.replace(/\r\n/g, '\n')
    const events: AiStreamEvent[] = []

    let boundary = this.buffer.indexOf('\n\n')
    while (boundary !== -1) {
      const rawBlock = this.buffer.slice(0, boundary)
      this.buffer = this.buffer.slice(boundary + 2)
      const parsed = parseSseBlock(rawBlock)
      if (parsed) {
        events.push(parsed)
      }
      boundary = this.buffer.indexOf('\n\n')
    }

    return events
  }

  flush(): AiStreamEvent[] {
    const remaining = this.buffer.trim()
    this.buffer = ''
    if (!remaining) return []
    const parsed = parseSseBlock(remaining)
    return parsed ? [parsed] : []
  }
}

export function parseSseBlock(rawBlock: string): AiStreamEvent | null {
  let eventName = 'message'
  const dataLines: string[] = []

  for (const line of rawBlock.split('\n')) {
    if (!line || line.startsWith(':')) continue
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart())
    }
  }

  if (dataLines.length === 0) return null
  const rawData = dataLines.join('\n')

  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(rawData) as Record<string, unknown>
  } catch {
    return null
  }

  switch (eventName) {
    case 'token':
      return typeof payload.text === 'string'
        ? { type: 'token', text: payload.text }
        : null
    case 'plan_ready':
      return { type: 'plan_ready' }
    case 'draft_generating':
      return { type: 'draft_generating' }
    case 'draft_plan':
      return payload.draft && typeof payload.draft === 'object'
        ? { type: 'draft_plan', draft: payload.draft as AiPlanDraft }
        : null
    case 'warning':
      return typeof payload.message === 'string'
        ? { type: 'warning', message: payload.message }
        : null
    case 'error':
      return typeof payload.message === 'string'
        ? { type: 'error', message: payload.message }
        : null
    case 'done':
      return { type: 'done', payload: payload as unknown as AiDoneEventPayload }
    default:
      return null
  }
}
