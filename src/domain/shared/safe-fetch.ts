/**
 * 利用者や外部コンテンツが指定した URL を取得するための共通処理。
 *
 * - http / https のみ
 * - 接続に実際に使うアドレスを検査する
 * - リダイレクトは 1 段ごとに検査し、回数を制限する
 * - 本文の読み取りまで含めたタイムアウトと、展開後のサイズ上限
 */
import dns from 'dns'
import http from 'http'
import https from 'https'
import net from 'net'
import { PassThrough, addAbortSignal, pipeline, type Transform } from 'stream'
import zlib from 'zlib'
import { SSRFError } from './errors'
import { isPrivateIP } from './ssrf-guard'

const MAX_REDIRECTS = 10
const MAX_CONTENT_ENCODINGS = 3
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

// グローバル fetch が送るヘッダーに合わせる（配信側の応答を変えないため）
const DEFAULT_HEADERS = {
  accept: '*/*',
  'accept-encoding': 'gzip, br',
  'accept-language': '*',
  'user-agent': 'node',
}

export interface SafeFetchOptions {
  /** リダイレクトと本文の読み取りを含む全体の制限時間 */
  timeoutMs: number
  /** 展開後の本文の上限 */
  maxBytes: number
  /** 上限に達したらエラーにせず、読めた範囲を返す */
  truncate?: boolean
  headers?: Record<string, string>
}

export interface SafeFetchResult {
  ok: boolean
  status: number
  text: string
}

export async function safeFetch(url: string, options: SafeFetchOptions): Promise<SafeFetchResult> {
  const signal = AbortSignal.timeout(options.timeoutMs)
  const headers: Record<string, string> = { ...DEFAULT_HEADERS }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    headers[name.toLowerCase()] = value
  }

  let target = parseTarget(url)
  for (let redirects = 0; ; redirects++) {
    const response = await request(target, headers, signal)
    const status = response.statusCode ?? 0
    const { location } = response.headers

    if (REDIRECT_STATUSES.has(status) && location) {
      response.destroy()
      if (redirects >= MAX_REDIRECTS) throw new Error('Too many redirects')
      target = parseTarget(new URL(decodeLocation(location), target).href)
      continue
    }

    if (status < 200 || status >= 300) {
      response.destroy()
      return { ok: false, status, text: '' }
    }

    return { ok: true, status, text: await readText(response, options, signal) }
  }
}

// ヘッダーは latin1 として読まれるので、UTF-8 のまま送られた URL は戻す（fetch と同じ挙動）
function decodeLocation(location: string): string {
  return /[^\x00-\x7f]/.test(location) ? Buffer.from(location, 'latin1').toString('utf8') : location
}

function parseTarget(url: string): URL {
  const target = new URL(url)
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new SSRFError('URL is not allowed')
  }
  // IP アドレスの直接指定では名前解決が呼ばれないため、ここで検査する
  const hostname = target.hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(hostname) && isPrivateIP(hostname)) {
    throw new SSRFError('URL is not allowed')
  }
  return target
}

// 接続時の名前解決そのものを検査し、事前検査と接続先が食い違わないようにする
const guardedLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '')
    if (addresses.length === 0 || addresses.some((a) => isPrivateIP(a.address))) {
      return callback(new SSRFError('URL is not allowed'), '')
    }
    if (options.all) return callback(null, addresses)
    callback(null, addresses[0].address, addresses[0].family)
  })
}

function request(
  target: URL,
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<http.IncomingMessage> {
  const client = target.protocol === 'https:' ? https : http
  // agent: false で接続を使い回さず、毎回 guardedLookup を通す。
  // ALPN は fetch に合わせる（指定がないと拒否する配信元がある）
  const options: https.RequestOptions & { ALPNProtocols: string[] } = {
    headers,
    signal,
    agent: false,
    lookup: guardedLookup,
    ALPNProtocols: ['http/1.1'],
  }
  return new Promise((resolve, reject) => {
    client
      .request(target, options, resolve)
      .on('error', reject)
      .end()
  })
}

function createDecoder(encoding: string): Transform | null {
  // 末尾が欠けた圧縮データも読めた分は受け付ける（fetch と同じ挙動）
  const zlibOptions = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH }
  switch (encoding) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip(zlibOptions)
    case 'deflate':
      return zlib.createInflate(zlibOptions)
    case 'br':
      return zlib.createBrotliDecompress()
    default:
      return null
  }
}

async function readText(
  response: http.IncomingMessage,
  { maxBytes, truncate }: SafeFetchOptions,
  signal: AbortSignal
): Promise<string> {
  const encodings = (response.headers['content-encoding'] ?? '')
    .toLowerCase()
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
  if (encodings.length > MAX_CONTENT_ENCODINGS) {
    response.destroy()
    throw new Error('Unsupported content encoding')
  }

  const output = new PassThrough()
  const decoders = encodings
    .reverse()
    .map(createDecoder)
    .filter((d) => d !== null)
  // エラーは output の読み取り側に伝わる
  pipeline([response, ...decoders, output], () => {})
  addAbortSignal(signal, output)

  const chunks: Buffer[] = []
  let size = 0
  // ループを抜けると output が破棄され、pipeline が接続も閉じる
  for await (const chunk of output) {
    const buffer = chunk as Buffer
    if (size + buffer.length > maxBytes) {
      if (!truncate) throw new Error('Response too large')
      chunks.push(buffer.subarray(0, maxBytes - size))
      break
    }
    chunks.push(buffer)
    size += buffer.length
  }

  // Response.text() と同じく UTF-8 として読み、BOM は取り除く
  return new TextDecoder().decode(Buffer.concat(chunks))
}
