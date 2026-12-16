import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {build} from 'esbuild'

const {outputFiles:[compiled]}=await build({
  stdin:{contents:"export {atlasListLimit,atlasListShift} from './ui/atlas.jsx'",
    resolveDir:fileURLToPath(new URL('../',import.meta.url))},
  write:false,bundle:true,format:'esm',target:'es2022',
})
const {atlasListLimit,atlasListShift}=await import('data:text/javascript;base64,'+
  Buffer.from(compiled.text).toString('base64'))

const port={top:324.92,bottom:1045.39,left:230.47,right:438.47}
const boj={top:1000.89,bottom:1044.89,left:230.47,right:438.47}
const frame={top:60,bottom:1024,left:0,right:1440}

test('S04: original selected BOJ centre is visible but the entire row is not',()=>{
  assert(boj.bottom<port.bottom && boj.bottom>frame.bottom)
  assert((boj.top+boj.bottom)/2<frame.bottom,'center hit is not a sufficient acceptance check')
  const shift=atlasListShift(boj,port,frame)
  assert(shift.top>20 && shift.left===0)
  const cap=atlasListLimit(port.top,frame.bottom)
  assert.equal(cap,691)
  assert(port.top+cap<=frame.bottom-8)
  // The real cap also works if this is the last row at max scrollTop.
  const actualPort={...port,bottom:port.top+cap}
  const finalRow={...boj,top:actualPort.bottom-44,bottom:actualPort.bottom}
  assert.deepEqual(atlasListShift(finalRow,actualPort,frame),{left:0,top:0})
  assert(finalRow.top>=frame.top && finalRow.bottom<frame.bottom)
})

test('S04: a clipped top edge and zoomed visual viewport use the intersection',()=>{
  const unaligned={top:30,bottom:920,left:200,right:435}
  const visible={top:86,bottom:740,left:210,right:800}
  const candidate={top:81,bottom:125,left:205,right:400}
  assert.deepEqual(atlasListShift(candidate,unaligned,visible),{left:-5,top:-5})
  assert(atlasListLimit(330,740)<atlasListLimit(330,936))
  assert.equal(atlasListLimit(900,768),0)
  assert.deepEqual(atlasListShift(candidate,unaligned,{...visible,bottom:visible.top}),{left:-5,top:0})
})

test('S04: mobile horizontal strip does not scroll vertically',()=>{
  const mobile={top:289.67,bottom:346.61,left:25,right:365}
  const selected={top:289.67,bottom:346.61,left:269.31,right:364.797}
  assert.deepEqual(atlasListShift(selected,mobile),{left:0,top:0})
  assert.deepEqual(atlasListShift({...selected,left:281,right:376,bottom:410},mobile),{left:11,top:0})
  assert.deepEqual(atlasListShift({...selected,left:10,right:105},mobile),{left:-15,top:0})
})


test('S04: visible updates preserve a manual scroll and remove desktop bindings at 920',()=>{
  const source=readFileSync(new URL('../ui/atlas.jsx',import.meta.url),'utf8')
  const hook=source.slice(source.indexOf('function watchAtlasList'),source.indexOf('export function createAtlas'))
  const make=new Function('window','document','ResizeObserver','requestAnimationFrame','cancelAnimationFrame',
    'atlasListLimit','atlasListShift',hook+';return watchAtlasList')
  const surface=()=>{
    const listeners=new Map()
    return {listeners,on(name,...args){listeners.get(name)?.(...args)},
      addEventListener(name,fn){listeners.set(name,fn)},removeEventListener(name,fn){
        assert.equal(listeners.get(name),fn);listeners.delete(name)
      }}
  }
  const narrow={...surface(),matches:false}, visual={...surface(),width:1440,height:1024,offsetTop:0,offsetLeft:0}
  const window={...surface(),visualViewport:visual,innerHeight:1024,innerWidth:1440,matchMedia:()=>narrow}
  const document={querySelector:()=>null}
  const css=new Map(), frames=new Map(), writes=[], scrolls=[]
  const style={setProperty(key,value){css.set(key,value);writes.push(value)},removeProperty(key){css.delete(key)}}
  const host={}, header={getBoundingClientRect:()=>({bottom:60})}
  const list={...surface(),style,parentElement:host,clientTop:0,clientLeft:0,clientWidth:208,
    scrollTop:2877,scrollLeft:0,scrollHeight:4000,
    get clientHeight(){return Math.min(720.47,parseFloat(css.get('--atlas-list-limit')||'720.47'))},
    getBoundingClientRect(){return port},
    closest(selector){return selector==='main' ? {querySelector:()=>header} : host},
    contains(row){return row===selected},
    scrollBy({top,left}){
      this.scrollTop=Math.max(0,Math.min(this.scrollTop+top,this.scrollHeight-this.clientHeight))
      this.scrollLeft+=left
      scrolls.push([top,left])
    }}
  const selected={getBoundingClientRect(){
    const difference=2877-list.scrollTop
    return {...boj,top:boj.top+difference,bottom:boj.bottom+difference}
  }}
  let disconnected=0, count=0
  class Observer {observe(){} disconnect(){disconnected++}}
  const raf=fn=>{frames.set(++count,fn);return count}
  const cancel=id=>frames.delete(id)
  const settle=()=>{
    const queued=[...frames.values()]
    frames.clear()
    for(const fn of queued)fn()
  }

  const watch=make(window,document,Observer,raf,cancel,atlasListLimit,atlasListShift)(list)
  watch.select(selected)
  settle()
  assert(selected.getBoundingClientRect().bottom<=port.top+list.clientHeight+0.001)
  assert.deepEqual(writes,['691px'],'same geometry does not repeatedly write')
  assert.equal(scrolls.length,1)

  list.scrollTop-=260 // Native scrollbar can dispatch only scroll, not pointerdown.
  list.on('scroll')
  const manual=list.scrollTop
  visual.height+=42
  visual.on('resize')
  settle()
  assert.deepEqual(writes,['691px','733px'])
  assert.equal(list.scrollTop,manual)
  assert.equal(scrolls.length,1)

  narrow.matches=true
  narrow.on('change')
  assert.equal(css.size,0)
  assert.equal(window.listeners.size,0)
  assert.equal(visual.listeners.size,0)
  assert.equal(list.listeners.size,0)
  assert.equal(disconnected,1)
  watch.stop()
  assert.equal(narrow.listeners.size,0)
  assert.equal(frames.size,0)
})

test('S04: the inline shell retains sibling spacing without leaking the footer rule',()=>{
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const generated=html.indexOf('/* TIDAL_CSS_START */')
  const shared='.viewport>*+*,.stackCol>*+*'
  const rule=html.indexOf(shared)
  assert(rule>=0 && rule<generated,'verify the non-generated rule, not a downstream override')
  assert.equal(html.lastIndexOf(shared,generated),rule,'the shared raw spacing selector is unambiguous')
  const end=html.indexOf('}',rule)+1
  assert.equal(html.slice(rule,end),shared+'{margin-top:var(--sp)}')
  const next=html.indexOf('}',end)+1
  assert.equal(html.slice(end,next),
    '.viewport footer{color:#667b91;text-align:center;font-size:11px;padding:10px 0 12px}')
})
