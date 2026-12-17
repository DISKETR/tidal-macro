import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const read=(file)=>readFileSync(new URL(`../${file}`,import.meta.url),'utf8')
const html=read('public/index.html')

function assertNativeLearningTarget(css) {
  // Match the actual button only, not a group offered diagnostic styles for
  // every learning control. The rule is unconditional, independent of theme.
  const blocks=[...css.matchAll(/(?:^|[}\n])\s*\.learning button\.lr-next\s*\{([^{}]+)\}/gm)]
  assert.equal(blocks.length,1,'the shared primary learning button has one target-size rule')
  const declarations=blocks[0][1].split(';').map(part=>part.trim()).filter(Boolean)
  assert.deepEqual(declarations,[
    'min-width:44px',
    'min-height:44px',
  ])
}

test('primary learning actions have a 44px native button in author source and generated page',()=>{
  // These protected legacy controls already render native buttons. No proxy
  // overlay/pseudo-element can make another control the primary hit target.
  const uses=[...html.matchAll(/"button",\{className:"lr-next(?: lr-add)?",[\s\S]{0,165}?children:\[("(?:[^"\\]|\\.)*")/g)]
  assert.deepEqual(uses.map(([,label])=>JSON.parse(label).trim()),[
    '下一课','挑战反常行情','记录结论','今日笔记',
  ])
  assertNativeLearningTarget(read('ui/palette.css'))
  assertNativeLearningTarget([...html.matchAll(/<style(?:\s[^>]*)?>([\s\S]*?)<\/style>/g)].map(([,css])=>css).join('\n'))
})
