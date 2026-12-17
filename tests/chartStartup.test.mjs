import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {runInNewContext} from 'node:vm'

const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')

test('X07: embedded faces keep their original bytes and useful Unicode coverage',()=>{
  const faces=[...html.matchAll(/@font-face\{font-family:MacroHan;src:url\(data:font\/woff2;base64,([A-Za-z0-9+/=]+)\).*?font-weight:(\d+).*?unicode-range:([^}]+)\}/g)]
  const hash=b=>createHash('sha256').update(b).digest('hex')
  assert.deepEqual(faces.map(([,asset,weight])=>[weight,hash(Buffer.from(asset,'base64'))]),[
    ['400','14fcf8be5c9f580b187e0e9e31fdc081bb5cb7c0beb157ebfc7e852640b85bab'],
    ['650','0b54626e83a31311c30a9504c755c4fcdacc9237d2fb0abca6c2d03e64cd7828']
  ])
  for(const [, , ,text] of faces){
    const spans=text.split(',').map(s=>{
      assert.match(s,/^U\+[0-9a-f]+(?:-[0-9a-f]+)?$/i)
      const [first,last=first]=s.slice(2).split('-')
      return [parseInt(first,16),parseInt(last,16)]
    })
    const supports=n=>spans.some(([a,b])=>a<=n&&n<=b)
    for(let cp=0x4e00;cp<=0x9fff;cp++)assert(supports(cp),'CJK block U+'+cp.toString(16))
    for(const cp of [0x107,0x10d,0x200c,0x200d,0xfe00,0xfe0f,0xe0100,0xe01ef]) assert(supports(cp))
    // The fallback must not download either face just to discover it has no arrowhead.
    for(const cp of [0x2304,0x25b8,0x25be])assert.equal(supports(cp),false)
    for(const cp of [0x25b6,0x25bc])assert(supports(cp))
  }
})

function chartFixture(onOption){
  const first=html.indexOf('function Zg('), end=html.indexOf('function Xg(',first)
  assert(first>=0&&end>first)
  const host={clientWidth:320,clientHeight:250}
  const calls=[]
  const size={w:host.clientWidth,h:host.clientHeight}
  let disposed=false, effect, observer
  const chart={
    isDisposed:()=>disposed,
    getWidth:()=>size.w, getHeight:()=>size.h,
    setOption(option){calls.push(['option',option.test]);onOption?.(fonts)},
    resize(){assert(!disposed);size.w=host.clientWidth;size.h=host.clientHeight;calls.push(['resize',size.w,size.h])},
    dispose(){disposed=true;calls.push(['dispose'])}
  }
  const fonts=new EventTarget()
  fonts.status='loaded'
  fonts.ready=Promise.resolve()
  const props={
    E1:{useRef:()=>({current:host}),useEffect:fn=>{effect=fn}},
    document:{fonts}, getComputedStyle:()=>({fontFamily:'MacroHan'}),
    pD:el=>{assert.equal(el,host);calls.push(['mount']);return chart},
    r2:{jsx:(tag,attr)=>[tag,attr]},
    ResizeObserver:class {
      constructor(fn){this.fn=fn;observer=this}
      observe(el){assert.equal(el,host)}
      disconnect(){this.disconnected=true}
    }
  }
  const render=runInNewContext(html.slice(first,end)+';Zg',props)
  const [,element]=render({option:{test:'real'},h:250,label:'Series'})
  assert.equal(element.role,'img')
  assert.equal(element['aria-label'],'Series')
  const close=effect()
  return {host,chart,close,calls,fonts,observer}
}

test('X07: mounting still draws synchronously; only a real size change resizes',async()=>{
  const f=chartFixture()
  assert.deepEqual(f.calls,[['mount'],['option','real']])
  await Promise.resolve()
  f.observer.fn()
  assert.equal(f.calls.length,2)
  f.host.clientWidth=390
  f.observer.fn()
  f.observer.fn()
  f.host.clientHeight=260
  f.observer.fn()
  f.host.clientWidth=0; f.host.clientHeight=0
  f.observer.fn()
  f.host.clientWidth=1440;f.host.clientHeight=250
  f.observer.fn()
  assert.deepEqual(f.calls.slice(2),[
    ['resize',390,250],['resize',390,260],['resize',0,0],['resize',1440,250]
  ])
  f.close()
  f.observer.fn()
  assert.equal(f.observer.disconnected,true)
  assert.deepEqual(f.calls.at(-1),['dispose'])
})

test('X07: a real font cycle rerenders once even at the same size, but never after dispose',async()=>{
  const initial=Promise.withResolvers()
  const f=chartFixture(fonts=>{fonts.ready=initial.promise;fonts.status='loading'})
  f.fonts.dispatchEvent(new Event('loading'))
  f.fonts.dispatchEvent(new Event('loading'))
  f.fonts.status='loaded';initial.resolve()
  await initial.promise
  assert.deepEqual(f.calls,[['mount'],['option','real'],['resize',320,250]])
  const late=Promise.withResolvers()
  f.fonts.ready=late.promise;f.fonts.status='loading'
  f.fonts.dispatchEvent(new Event('loading'))
  f.close()
  late.resolve()
  await late.promise
  assert.deepEqual(f.calls,[['mount'],['option','real'],['resize',320,250],['dispose']])
})
