import dns from 'dns/promises'
import net from 'net'
import { SSRFError } from './errors'

// 公開インターネットではない IPv4 の範囲
const blockedV4 = new net.BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedV4.addSubnet(address, prefix, 'ipv4')
}

// IPv6 はグローバルユニキャストだけを許可し、その中の特殊用途は除く。
// IPv4-mapped (::ffff:0:0/96) や NAT64 はこの範囲外なので拒否される
const globalV6 = new net.BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const blockedV6 = new net.BlockList()
for (const [address, prefix] of [
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  blockedV6.addSubnet(address, prefix, 'ipv6')
}

export function isPrivateIP(ip: string): boolean {
  switch (net.isIP(ip)) {
    case 4:
      return blockedV4.check(ip, 'ipv4')
    case 6:
      return !globalV6.check(ip, 'ipv6') || blockedV6.check(ip, 'ipv6')
    default:
      return true
  }
}

export async function validateUrl(url: string): Promise<void> {
  let parsedUrl: URL
  try {
    parsedUrl = new URL(url)
  } catch {
    throw new SSRFError('Invalid URL format')
  }

  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new SSRFError('URL must start with http:// or https://')
  }

  if (url.length > 2048) {
    throw new SSRFError('URL must be 2048 characters or less')
  }

  // IPv6 リテラルの角括弧を外す
  const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(hostname)) {
    if (isPrivateIP(hostname)) throw new SSRFError('URL is not allowed')
    return
  }

  try {
    const addresses = await dns.lookup(hostname, { all: true })
    for (const addr of addresses) {
      if (isPrivateIP(addr.address)) {
        throw new SSRFError('URL is not allowed')
      }
    }
  } catch (err) {
    if (err instanceof SSRFError) throw err
    throw new SSRFError('URL is not allowed')
  }
}
