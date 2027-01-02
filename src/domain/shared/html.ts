/**
 * 外部から取得した HTML を扱う最小限の処理。
 * 大きな入力も扱えるようにしている。
 */

/** `<` から次の `>` までを取り除く */
export function stripTags(html: string): string {
  let result = ''
  let position = 0
  while (position < html.length) {
    const open = html.indexOf('<', position)
    if (open === -1) break
    const close = html.indexOf('>', open + 1)
    if (close === -1) break
    result += html.slice(position, open)
    position = close + 1
  }
  return result + html.slice(position)
}

const SPACE_OR_SLASH = /[\s/]/
const NAME_END = /[\s/>=]/
const SPACE = /\s/
const UNQUOTED_END = /[\s>]/

/** 指定した要素の開始タグごとに、引用符で囲まれた属性を返す（属性名は小文字） */
export function* iterateTags(html: string, tagName: string): Generator<Map<string, string>> {
  const opener = new RegExp(`<${tagName}(?=[\\s/])`, 'gi')
  const skip = (from: number, pattern: RegExp) => {
    let i = from
    while (i < html.length && pattern.test(html[i])) i++
    return i
  }

  while (opener.exec(html)) {
    const attributes = new Map<string, string>()
    let i = opener.lastIndex

    while (i < html.length) {
      i = skip(i, SPACE_OR_SLASH)
      if (i >= html.length || html[i] === '>') break

      const nameStart = i++
      while (i < html.length && !NAME_END.test(html[i])) i++
      const name = html.slice(nameStart, i).toLowerCase()

      i = skip(i, SPACE)
      if (html[i] !== '=') continue
      i = skip(i + 1, SPACE)

      const quote = html[i]
      if (quote === '"' || quote === "'") {
        const end = html.indexOf(quote, i + 1)
        // 閉じていない引用符は、このタグの解析をそこで打ち切る
        if (end === -1) break
        if (!attributes.has(name)) attributes.set(name, html.slice(i + 1, end))
        i = end + 1
      } else {
        while (i < html.length && !UNQUOTED_END.test(html[i])) i++
      }
    }

    opener.lastIndex = i
    yield attributes
  }
}
