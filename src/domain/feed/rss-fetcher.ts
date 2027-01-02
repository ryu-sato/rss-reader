import Parser from '@/domain/shared/rss-parser'
import { safeFetch, type SafeFetchResult } from '@/domain/shared/safe-fetch'
import { FeedFetchError, InvalidFeedFormatError } from '@/domain/shared/errors'
import type { FetchedFeedInfo } from './feed'

const FETCH_TIMEOUT_MS = 30_000
const MAX_FEED_BYTES = 3 * 1024 * 1024

type FeedOutput = Parser.Output<Record<string, unknown>> & {
  icon?: string
}

const parser = new Parser<FeedOutput>({
  customFields: {
    feed: ['icon'],
  },
})

export async function fetchFeed(url: string): Promise<FetchedFeedInfo> {
  let response: SafeFetchResult
  try {
    response = await safeFetch(url, { timeoutMs: FETCH_TIMEOUT_MS, maxBytes: MAX_FEED_BYTES })
  } catch {
    throw new FeedFetchError('Failed to fetch the feed URL')
  }

  if (!response.ok) {
    throw new FeedFetchError('Failed to fetch the feed URL')
  }

  const { text } = response

  let feed: FeedOutput
  try {
    feed = await parser.parseString(text)
  } catch {
    throw new InvalidFeedFormatError('URL is not a valid RSS/Atom feed')
  }

  const title = feed.title?.trim() || url
  const description = feed.description?.trim() || null
  // RSS 2.0: feed.image?.url, Atom: feed.icon
  const faviconUrl = feed.image?.url ?? feed.icon ?? null

  return {
    title,
    description,
    faviconUrl,
    lastFetchedAt: new Date(),
  }
}
