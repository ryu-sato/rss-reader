// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import dns from 'dns'
import http from 'http'
import type { AddressInfo } from 'net'
import zlib from 'zlib'

// テストはループバックだけで完結させる。127.0.0.1 を「公開」、
// 127.0.0.2 を「内部」とみなし、それ以外は実際の判定を使う
vi.mock('./ssrf-guard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ssrf-guard')>()
  return { ...actual, isPrivateIP: (ip: string) => ip !== '127.0.0.1' && actual.isPrivateIP(ip) }
})

import { safeFetch } from './safe-fetch'
import { SSRFError } from './errors'

const OPTIONS = { timeoutMs: 2000, maxBytes: 1024 }

let origin: string
let internalPort: number
let internalHits = 0

const server = http.createServer((req, res) => {
  const redirect = (location: string) => res.writeHead(302, { location }).end()
  switch (req.url) {
    case '/ok':
      return void res.end('\ufeffhello')
    case '/headers':
      return void res.end(JSON.stringify(req.headers))
    case '/redirect':
      return void redirect('/ok')
    case '/redirect-utf8':
      return void redirect(Buffer.from('/記事', 'utf8').toString('latin1'))
    case '/%E8%A8%98%E4%BA%8B':
      return void res.end('utf8')
    case '/loop':
      return void redirect('/loop')
    case '/to-internal':
      return void redirect(`http://127.0.0.2:${internalPort}/`)
    case '/to-file':
      return void redirect('file:///etc/hostname')
    case '/large':
      return void res.end('a'.repeat(5000))
    case '/gzip':
      return void res.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync('compressed'))
    case '/gzip-large':
      return void res
        .writeHead(200, { 'content-encoding': 'gzip' })
        .end(zlib.gzipSync(Buffer.alloc(10 * 1024 * 1024)))
    case '/slow': {
      res.writeHead(200)
      const timer = setInterval(() => res.write('.'), 50)
      return void res.on('close', () => clearInterval(timer))
    }
    default:
      return void res.writeHead(404).end('missing')
  }
})
const internal = http.createServer((_req, res) => {
  internalHits++
  res.end('internal')
})

const listen = (s: http.Server, host: string) =>
  new Promise<number>((resolve) => s.listen(0, host, () => resolve((s.address() as AddressInfo).port)))

beforeAll(async () => {
  origin = `http://127.0.0.1:${await listen(server, '127.0.0.1')}`
  internalPort = await listen(internal, '127.0.0.2')
})

afterAll(() => {
  for (const s of [server, internal]) {
    s.closeAllConnections()
    s.close()
  }
})

beforeEach(() => {
  internalHits = 0
})

afterEach(() => {
  vi.restoreAllMocks()
})

function resolveTo(address: string) {
  vi.spyOn(dns, 'lookup').mockImplementation(((
    _host: string,
    _options: unknown,
    callback: (error: null, addresses: dns.LookupAddress[]) => void
  ) => callback(null, [{ address, family: 4 }])) as unknown as typeof dns.lookup)
}

describe('safeFetch', () => {
  it('returns the body without BOM', async () => {
    await expect(safeFetch(`${origin}/ok`, OPTIONS)).resolves.toEqual({ ok: true, status: 200, text: 'hello' })
  })

  it('sends default headers and lets callers override them', async () => {
    const { text } = await safeFetch(`${origin}/headers`, { ...OPTIONS, headers: { 'User-Agent': 'custom' } })
    expect(JSON.parse(text)).toMatchObject({ accept: '*/*', 'user-agent': 'custom' })
  })

  it('returns ok: false for error statuses', async () => {
    await expect(safeFetch(`${origin}/none`, OPTIONS)).resolves.toEqual({ ok: false, status: 404, text: '' })
  })

  it('follows redirects and decompresses', async () => {
    expect((await safeFetch(`${origin}/redirect`, OPTIONS)).text).toBe('hello')
    expect((await safeFetch(`${origin}/gzip`, OPTIONS)).text).toBe('compressed')
  })

  it('follows a redirect to a non-ASCII path', async () => {
    expect((await safeFetch(`${origin}/redirect-utf8`, OPTIONS)).text).toBe('utf8')
  })

  it('limits the number of redirects', async () => {
    await expect(safeFetch(`${origin}/loop`, OPTIONS)).rejects.toThrow('Too many redirects')
  })

  it.each(['ftp://example.test/', 'file:///etc/hostname', 'http://user:pw@example.test/'])(
    'rejects %s',
    async (url) => {
      await expect(safeFetch(url, OPTIONS)).rejects.toThrow(SSRFError)
    }
  )

  it.each(['/to-internal', '/to-file'])('checks the redirect target of %s', async (path) => {
    await expect(safeFetch(`${origin}${path}`, OPTIONS)).rejects.toThrow(SSRFError)
    expect(internalHits).toBe(0)
  })

  it.each(['127.0.0.2', '0.0.0.0', '[::1]', '[::ffff:127.0.0.2]'])('rejects the address %s', async (host) => {
    await expect(safeFetch(`http://${host}:${internalPort}/`, OPTIONS)).rejects.toThrow(SSRFError)
    expect(internalHits).toBe(0)
  })

  it('checks the address actually used for the connection', async () => {
    resolveTo('127.0.0.2')
    await expect(safeFetch(`http://other.example.test:${internalPort}/`, OPTIONS)).rejects.toThrow(SSRFError)
    expect(internalHits).toBe(0)
  })

  it('connects through a hostname that resolves to an allowed address', async () => {
    resolveTo('127.0.0.1')
    const url = origin.replace('127.0.0.1', 'public.example.test')
    expect((await safeFetch(`${url}/ok`, OPTIONS)).text).toBe('hello')
  })

  it.each(['/large', '/gzip-large'])('rejects an oversized body from %s', async (path) => {
    await expect(safeFetch(`${origin}${path}`, OPTIONS)).rejects.toThrow('Response too large')
  })

  it('truncates instead when requested', async () => {
    const { text } = await safeFetch(`${origin}/large`, { ...OPTIONS, truncate: true })
    expect(text).toHaveLength(1024)
  })

  it('applies the timeout while reading the body', async () => {
    const startedAt = performance.now()
    await expect(safeFetch(`${origin}/slow`, { ...OPTIONS, timeoutMs: 300 })).rejects.toThrow()
    expect(performance.now() - startedAt).toBeLessThan(1500)
  })
})
