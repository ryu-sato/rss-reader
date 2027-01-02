import Parser from 'rss-parser'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const parserUtils: { getSnippet: (html: string) => string } = require('rss-parser/lib/utils')

// このアプリは contentSnippet を使わないので、本文ごとの生成処理を無効にする
parserUtils.getSnippet = () => ''

export default Parser
