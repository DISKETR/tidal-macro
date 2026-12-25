import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'

// Only these two adjacent MacroHan @font-face rules are disposable in the
// Pages artifact. Pin the entire CSS span, including the faces and their ranges.
const faceDigest='fe10fe45e4da1a5000a292be54316f5321c64f550b5ccf8bb8e8339513d2e3f7'
const systemFonts='system-ui,-apple-system,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC","Noto Sans CJK SC","Heiti SC",sans-serif'

export function pagesHTML(html) {
  const start=html.indexOf('@font-face{font-family:MacroHan;')
  const end=html.indexOf(':root{--ui-font:',start)
  const headEnd=html.indexOf('</head>')
  assert(start>=0 && end>start && headEnd>end,'Missing inline MacroHan styles')
  assert.equal(createHash('sha256').update(html.slice(start,end)).digest('hex'),faceDigest,
    'Review the updated MacroHan styles before publishing')

  // Keep all other font assets, license notices and numeric settings. The
  // original shell and the bundled UI each supply a default family list.
  const head=html.slice(0,start)+html.slice(end,headEnd)
  const stack=/:root\{--ui-font:[^{};]+/g
  const families=head.match(stack)
  assert(families?.length===2 && families.every(value=>value.includes('MacroHan,')) &&
    !head.includes('@font-face{font-family:MacroHan;'),'Unexpected font declarations')
  return head.replace(stack,':root{--ui-font:'+systemFonts)+html.slice(headEnd)
}
