import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

const css=readFileSync(new URL('../ui/desk.css',import.meta.url),'utf8')
const tokens=Object.fromEntries([...css.matchAll(/--([a-z-]+):\s*#([\da-f]{6})\b/gi)]
  .map(([,name,hex])=>[name,hex]))

const luminance=hex=>{
  assert.match(hex,/^[\da-f]{6}$/i)
  const rgb=hex.match(/../g).map(pair=>parseInt(pair,16)/255)
    .map(v=>v<=.04045 ? v/12.92 : ((v+.055)/1.055)**2.4)
  return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722
}
const contrast=(foreground,background)=>{
  const a=luminance(foreground), b=luminance(background)
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
}
const atLeast=(foreground,background,min)=>{
  const value=contrast(tokens[foreground],tokens[background])
  assert(value>=min,`${foreground} on ${background}: ${value.toFixed(3)} < ${min}`)
}

test('research chrome keeps readable neutral text and explicit data states',()=>{
  for(const fg of ['text','mt','accent','teal','red','attention']) {
    for(const bg of ['bg','panel','surface','input','selected']) atLeast(fg,bg,4.5)
  }
  atLeast('action-ink','action',4.5)
})

test('keyboard and slider cues have visual contrast even on raised surfaces',()=>{
  for(const bg of ['bg','panel','surface','selected']) {
    atLeast('action',bg,3)
    atLeast('control-edge',bg,3)
  }
  atLeast('action','input',3)
})

test('the embedded SVG forced-color fallback is confined to chart text',()=>{
  const context=readFileSync(new URL('../ui/chartContext.css',import.meta.url),'utf8')
    .replace(/\/\*[\s\S]*?\*\//g,'')
  // A named renderer host and one text-only declaration are the contract.
  // Browser fixtures separately exercise SVG axes, icons and series paths.
  const blocks=[...context.matchAll(/@media\s*\(forced-colors\s*:\s*active\)\s*\{\s*([^{}]+?)\s*\{\s*([^{}]+?)\s*\}\s*\}/g)]
  assert.deepEqual(blocks.map(([,selector,property])=>[selector,property]),[
    ['div[role="img"][_echarts_instance_] svg text','fill:CanvasText'],
  ])
  assert.equal([...context.matchAll(/\[_echarts_instance_\]/g)].length,1)
})
