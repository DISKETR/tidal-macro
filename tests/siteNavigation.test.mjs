import {test} from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'

const source=await build({entryPoints:['ui/navigation.jsx'],bundle:true,format:'esm',target:'es2022',write:false})
const {createNavigation}=await import('data:text/javascript;base64,'+Buffer.from(source.outputFiles[0].text).toString('base64'))
const React={
  Fragment:Symbol('fragment'),
  createElement:(type,props,...children)=>({type,props:props || {},children:children.flat(Infinity).filter(Boolean)}),
  useMemo:fn=>fn(),useRef:()=>({current:null}),useState:value=>[value,()=>{}],useLayoutEffect(){},useEffect(){}
}

test('Chart-only views can initialise without constructing the navigation catalogue',()=>{
  for (const options of [{React},{React,links:{}}]) {
    assert.equal(typeof createNavigation(options),'function')
  }
})

function render(hash,mode='public') {
  const links=['home','news','calendar','btc','fed','cross','graph','atlas','replay','learn','report','sources',
    mode==='public'?'stocks':'watchlist'].map(id=>Object.freeze([id,id,()=>null]))
  const Navigation=createNavigation({React,links:Object.freeze(links)})
  const calls=[]
  const page=hash.slice(1).split(/[/?]/)[0]
  const previous=globalThis.location
  try {
    globalThis.location={hash}
    const [skip,side,quick]=Navigation({page,go:(...args)=>calls.push(args),open:false}).children
    assert.equal(skip.type,'button')
    assert.equal(skip.children[0],'跳至正文')
    assert.equal(typeof skip.props.onClick,'function')
    const menu=side.children.find(el=>el.type==='nav')
    return {calls,menu:menu.children.flatMap(group=>group.children.filter(c=>c.type==='button')),quick:quick?.children}
  } finally {
    if (previous===undefined) delete globalThis.location
    else globalThis.location=previous
  }
}

const labels=buttons=>buttons.map(button=>button.children.at(-1))
const current=buttons=>labels(buttons.filter(button=>button.props['aria-current']==='page'))

for (const [mode,directory,caption] of [['public','stocks','股市'],['private','watchlist','自选']]) {
  test('Site navigation keeps '+mode+' routes distinct and dispatches the original targets',()=>{
    const {menu,quick,calls}=render('#news',mode)
    assert.deepEqual(labels(menu),['home','研究跟踪','report','news','calendar',directory,'全球市场','btc',
      'fed','cross','graph','replay','learn','atlas','sources'])
    assert.deepEqual(labels(quick),['总览',caption,'经济日历','跟踪'])
    for (const button of quick) button.props.onClick()
    assert.deepEqual(calls,[['home'],[directory],['calendar'],['asset','tracking']])
    menu[6].props.onClick()
    assert.deepEqual(calls.at(-1),['asset','desk-us10y',{through:null,chartFrom:null,chartTo:null,deskDay:null}])
  })
}

test('Site navigation highlights one parent for each old detail route, excluding invalid asset citations',()=>{
  for (const [hash,label,shortcut] of [
    ['#market-stock?symbol=MU','stocks',null],
    ['#stock?symbol=NVDA','watchlist',null],
    ['#story/article','news'],
    ['#asset/desk-gold?days=7','全球市场'],
    ['#asset/desk-us10y?issued=broken','home','总览'],
    ['#asset/tracking?hash=broken','home','总览'],
    ['#asset/tracking/malformed','home','总览'],
    ['#asset/tracking?days=7','研究跟踪','跟踪'],
    ['#calendar/auto-pce-2026-12-23','calendar','经济日历'],
    ['#cross/sectors?group=memory','cross'],
    ['#replay/release%3Abea-pce-2026-11-25','replay',null]
  ]) {
    const {menu,quick}=render(hash,label==='watchlist'?'private':'public')
    assert.deepEqual(current(menu),[label],hash)
    if (shortcut===null) assert.equal(quick,undefined,hash)
    else assert.deepEqual(current(quick),shortcut?[shortcut]:[],hash)
  }
})

test('Retapping the current shortcut preserves the date, filters and tracking instance',()=>{
  for (const hash of ['#home?days=7','#calendar/auto-pce-2026-12-23','#asset/tracking','#stocks','#watchlist']) {
    const {calls,quick}=render(hash,hash==='#watchlist'?'private':'public')
    quick.find(button=>button.props['aria-current']).props.onClick()
    assert.deepEqual(calls,[],hash)
  }
  const {calls,quick}=render('#asset/us10y')
  quick[0].props.onClick()
  assert.deepEqual(calls,[['home']])
})
