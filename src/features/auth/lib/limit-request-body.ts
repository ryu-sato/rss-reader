/**
 * リクエスト本文の大きさを制限してからハンドラーに渡す。
 * content-length がない場合に備え、読みながら数えて上限で打ち切る。
 */
export function limitRequestBody(
  handler: (request: Request) => Promise<Response>,
  maxBytes: number
) {
  return async (request: Request): Promise<Response> => {
    if (!request.body) return handler(request)
    if (Number(request.headers.get('content-length')) > maxBytes) return tooLarge()

    const reader = request.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => {})
        return tooLarge()
      }
      chunks.push(value)
    }

    return handler(
      new Request(request.url, {
        method: request.method,
        headers: request.headers,
        body: Buffer.concat(chunks),
      })
    )
  }
}

function tooLarge(): Response {
  return Response.json({ error: 'Payload too large' }, { status: 413 })
}
