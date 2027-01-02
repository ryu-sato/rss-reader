import { describe, it, expect } from 'vitest'
import { iterateTags, stripTags } from './html'

const first = (html: string, tag: string) => [...iterateTags(html, tag)][0]

describe('stripTags', () => {
  it.each([
    ['<p>a <b>b</b></p>', 'a b'],
    ['1 > 0 <br/>ok', '1 > 0 ok'],
    ['a < b', 'a < b'],
    ['<a <b>x', 'x'],
  ])('strips %s', (input, expected) => {
    expect(stripTags(input)).toBe(expected)
  })
})

describe('iterateTags', () => {
  it('reads quoted attributes in any order', () => {
    const attributes = first(`<META content="it's > here" data-x=1 property='og:image' />`, 'meta')
    expect(attributes.get('content')).toBe("it's > here")
    expect(attributes.get('property')).toBe('og:image')
  })

  it('continues after an unterminated quote', () => {
    const tags = [...iterateTags(`<img src="a.png> <img src='b.png'>`, 'img')]
    expect(tags.at(-1)?.get('src')).toBe('b.png')
  })
})

describe('large input', () => {
  it('handles a large document with unclosed tags', () => {
    const input = '<p '.repeat(100_000)
    expect(stripTags(input)).toBe(input)
    expect([...iterateTags(input, 'p')]).toHaveLength(1)
  })
})
