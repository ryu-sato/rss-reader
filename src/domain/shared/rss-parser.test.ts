// @vitest-environment node
import { describe, it, expect } from 'vitest'
import Parser from './rss-parser'

describe('rss-parser', () => {
  it('keeps the content without generating a snippet', async () => {
    const xml = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title><item><description><![CDATA[<p>hello</p>]]></description></item></channel></rss>`
    const feed = await new Parser().parseString(xml)
    expect(feed.items[0].content).toBe('<p>hello</p>')
    expect(feed.items[0].contentSnippet).toBe('')
  })
})
