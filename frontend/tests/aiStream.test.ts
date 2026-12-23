import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AiSseParser } from '../src/lib/aiStream.ts'

describe('AiSseParser', () => {
  it('parses chunked SSE frames including tokens, draft_generating, draft_plan, and done', () => {
    const parser = new AiSseParser()
    const stream = [
      ': keep-alive\n\n',
      'event: token\ndata: {"text":"Hello "}\n\nevent: to',
      'ken\r\ndata: {"text":"athlete!"}\r\n\r\n',
      'event: draft_generating\ndata: {"status":"building_preview"}\n\n',
      'event: draft_plan\ndata: {"draft":{"name":"Upper/Lower","description":null,"split_type":"upper_lower","days":[],"validation_warnings":[]}}\n\n',
      'event: done\ndata: {"user_message_id":"u1","assistant_message_id":"a1","assistant_text":"Hello athlete!","daily_used":1,"daily_limit":20,"remaining":19,"user_turn_count":1}\n\n',
    ]

    const events = stream.flatMap((chunk) => parser.push(chunk))
    events.push(...parser.flush())

    assert.equal(events.length, 5)
    assert.deepEqual(events[0], { type: 'token', text: 'Hello ' })
    assert.deepEqual(events[1], { type: 'token', text: 'athlete!' })
    assert.deepEqual(events[2], { type: 'draft_generating' })
    assert.equal(events[3].type, 'draft_plan')
    if (events[3].type === 'draft_plan') {
      assert.equal(events[3].draft.name, 'Upper/Lower')
    }
    assert.equal(events[4].type, 'done')
    if (events[4].type === 'done') {
      assert.equal(events[4].payload.remaining, 19)
    }
  })

  it('ignores malformed JSON frames while keeping subsequent valid events', () => {
    const parser = new AiSseParser()
    const events = parser.push(
      'event: token\ndata: {broken\n\nevent: warning\ndata: {"message":"Dropped 1 item"}\n\n'
    )
    assert.deepEqual(events, [{ type: 'warning', message: 'Dropped 1 item' }])
  })
})
