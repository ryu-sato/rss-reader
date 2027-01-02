// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { limitRequestBody } from './limit-request-body'

const LIMIT = 1024
const URL_ = 'http://localhost/api/auth/example'

function setup() {
  const handler = vi.fn(async (request: Request) => new Response(await request.text()))
  return { handler, limited: limitRequestBody(handler, LIMIT) }
}

function streamRequest(chunkCount: number, onPull: () => void) {
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull()
      if (sent++ >= chunkCount) return controller.close()
      controller.enqueue(new Uint8Array(512).fill(97))
    },
  })
  return new Request(URL_, { method: 'POST', body, duplex: 'half' } as RequestInit)
}

describe('limitRequestBody', () => {
  it('passes a small body and headers to the handler unchanged', async () => {
    const { handler, limited } = setup()
    const response = await limited(
      new Request(URL_, { method: 'POST', body: '{"a":1}', headers: { cookie: 'x=1' } })
    )
    expect(await response.text()).toBe('{"a":1}')
    expect(handler.mock.calls[0][0].headers.get('cookie')).toBe('x=1')
  })

  it('accepts a body of exactly the limit', async () => {
    const { limited } = setup()
    const response = await limited(new Request(URL_, { method: 'POST', body: 'a'.repeat(LIMIT) }))
    expect(response.status).toBe(200)
  })

  it('returns 413 based on content-length', async () => {
    const { handler, limited } = setup()
    const response = await limited(
      new Request(URL_, { method: 'POST', body: 'a', headers: { 'content-length': `${LIMIT + 1}` } })
    )
    expect(response.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
  })

  it('stops reading a body without content-length once over the limit', async () => {
    const { handler, limited } = setup()
    const onPull = vi.fn()
    const response = await limited(streamRequest(1000, onPull))
    expect(response.status).toBe(413)
    expect(handler).not.toHaveBeenCalled()
    expect(onPull.mock.calls.length).toBeLessThan(10)
  })
})
