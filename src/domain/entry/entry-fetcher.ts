import Parser from '@/domain/shared/rss-parser'
import { iterateTags, stripTags } from '@/domain/shared/html'
import { safeFetch, type SafeFetchResult } from '@/domain/shared/safe-fetch'
import type { FetchedEntryData } from '@/domain/entry/entry'

const FETCH_TIMEOUT_MS = 30_000
const OG_TIMEOUT_MS = 5_000
const MAX_FEED_BYTES = 3 * 1024 * 1024
const MAX_OG_BYTES = 512 * 1024
// 1 回の取得で取り込む件数。保持するのはフィードごとに 500 件なので余裕を持たせる
const MAX_ITEMS_PER_FETCH = 1000

type RSSItem = Parser.Item & {
  contentEncoded?: string
  'media:content'?: { $: { url?: string; medium?: string } }[]
  'media:thumbnail'?: { $: { url?: string } }[]
  'itunes:image'?: { $: { href?: string } }
}

const parser = new Parser<Record<string, unknown>, RSSItem>({
  customFields: {
    item: [
      ['content:encoded', 'contentEncoded'],
      ['media:content', 'media:content', { keepArray: true }],
      ['media:thumbnail', 'media:thumbnail', { keepArray: true }],
      ['itunes:image', 'itunes:image'],
    ],
  },
})

function stripHtml(html: string): string {
  return stripTags(html)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractFirstImageUrl(html: string): string | null {
  for (const attributes of iterateTags(html, 'img')) {
    // 遅延読み込みの data-src なども拾う。複数あれば後に書かれたものを使う
    const src = [...attributes].filter(([name, value]) => name.endsWith('src') && value).at(-1)
    if (src) return src[1]
  }
  return null
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

const OG_IMAGE_PROPERTIES = ['og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']

function extractOgImage(html: string): string | null {
  const found = new Map<string, string>()
  for (const attributes of iterateTags(html, 'meta')) {
    const property = attributes.get('property')?.toLowerCase()
    const content = attributes.get('content')
    if (property && content && !found.has(property)) found.set(property, content)
  }
  const property = OG_IMAGE_PROPERTIES.find((p) => found.has(p))
  // 抽出した値は HTML の部分文字列で、そのままだとページ全体がメモリに残るので複製する
  return property ? Buffer.from(decodeHtmlEntities(found.get(property)!)).toString() : null
}

async function fetchOgImage(url: string): Promise<string | null> {
  try {
    const res = await safeFetch(url, {
      timeoutMs: OG_TIMEOUT_MS,
      maxBytes: MAX_OG_BYTES,
      // meta は先頭側にあるので、大きなページは読めた範囲から抽出する
      truncate: true,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; RSSReader/1.0)',
        Accept: 'text/html',
      },
    })
    return res.ok ? extractOgImage(res.text) : null
  } catch {
    return null
  }
}

function extractImageUrl(item: RSSItem, rawContent: string | null, rawDescription: string | null): string | null {
  // 1. RSS 2.0 enclosure
  if (item.enclosure?.url) {
    const type = item.enclosure.type ?? ''
    const url = item.enclosure.url
    // Accept if type is image/* or if URL looks like an image
    if (type.startsWith('image/') || /\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(url)) {
      return url
    }
  }

  // 2. media:content (Media RSS)
  const mediaContent = item['media:content']
  if (mediaContent) {
    const imageMedia = mediaContent.find(
      (m) => m.$.url && (!m.$.medium || m.$.medium === 'image')
    )
    if (imageMedia?.$.url) return imageMedia.$.url
  }

  // 3. media:thumbnail
  const mediaThumbnail = item['media:thumbnail']
  if (mediaThumbnail?.[0]?.$.url) {
    return mediaThumbnail[0].$.url
  }

  // 4. itunes:image
  if (item['itunes:image']?.$.href) {
    return item['itunes:image'].$.href
  }

  // 5. First <img> in content or description
  if (rawContent) {
    const url = extractFirstImageUrl(rawContent)
    if (url) return url
  }
  if (rawDescription) {
    const url = extractFirstImageUrl(rawDescription)
    if (url) return url
  }

  return null
}

// 件数が多いフィードは、公開日時が新しいものを残す（古い順に並べる配信もあるため）
function limitItems(items: RSSItem[]): RSSItem[] {
  if (items.length <= MAX_ITEMS_PER_FETCH) return items
  const time = (item: RSSItem) => Date.parse(item.pubDate ?? '') || 0
  return [...items].sort((a, b) => time(b) - time(a)).slice(0, MAX_ITEMS_PER_FETCH)
}

export async function fetchEntries(feedUrl: string): Promise<FetchedEntryData[]> {
  let response: SafeFetchResult
  try {
    response = await safeFetch(feedUrl, { timeoutMs: FETCH_TIMEOUT_MS, maxBytes: MAX_FEED_BYTES })
  } catch (err) {
    throw new Error(`Failed to fetch entries from ${feedUrl}: ${err}`)
  }

  if (!response.ok) {
    throw new Error(`Failed to fetch entries: HTTP ${response.status}`)
  }

  const { text } = response
  const feed = await parser.parseString(text)

  const entries: FetchedEntryData[] = limitItems(feed.items ?? []).map((item) => {
    const rawContent = item.contentEncoded ?? null
    const rawDescription = item.content ?? null

    return {
      guid: item.guid ?? item.link ?? item.title ?? '',
      title: item.title?.trim() || item.link || '',
      link: item.link ?? '',
      description: rawDescription ? stripHtml(rawDescription) : null,
      content: rawContent ? stripHtml(rawContent) : null,
      imageUrl: extractImageUrl(item, rawContent, rawDescription),
      publishedAt: item.pubDate ? new Date(item.pubDate) : null,
    }
  })

  // Fetch OGP images for entries that have no image from the RSS feed
  const noImageEntries = entries.filter((e) => !e.imageUrl && e.link)
  const BATCH_SIZE = 5
  for (let i = 0; i < noImageEntries.length; i += BATCH_SIZE) {
    const batch = noImageEntries.slice(i, i + BATCH_SIZE)
    const results = await Promise.allSettled(batch.map((e) => fetchOgImage(e.link)))
    results.forEach((result, idx) => {
      if (result.status === 'fulfilled' && result.value) {
        noImageEntries[i + idx].imageUrl = result.value
      }
    })
  }

  return entries
}
