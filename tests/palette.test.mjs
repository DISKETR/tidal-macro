import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {signedReadingDirection,signedReadingClass} from '../ui/signedInk.js'
import {join} from 'node:path'
import {runInNewContext} from 'node:vm'
import {signed,change} from '../lib/research.ts'
import {readMarketSeries} from '../ui/market.js'
import {observation} from '../ui/observation.js'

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

const palette=readFileSync(new URL('../ui/palette.css',import.meta.url),'utf8')
const load=file=>readFileSync(new URL('../ui/'+file,import.meta.url),'utf8')

test('the verified market inks stay separate from signals and retain their contrast',()=>{
  assert.equal(tokens['market-up'],'2ebd85')
  assert.equal(tokens['market-down'],'f6465d')
  assert.equal(tokens.teal,'46dbad')
  assert.equal(tokens.red,'ff8292')
  atLeast('market-down','bg',4.5)
  for(const surface of ['bg','panel','surface','input','selected']) {
    atLeast('market-up',surface,4.5)
    atLeast('market-down',surface,3) // signed solid marks, not tiny red text
  }
  const plain=palette.split('@media (forced-colors:active)')[0]
  // Directional colors must also work when a browser ignores forced-colors.
  const scope='.facts,.factor,.etfPanel,.assetReading,.sectorRows,.outcome .results,.candleReadout,.matchMedian,.matchMoves'
  assert(plain.includes('.app :is('+scope+') .pos {\n  --teal:var(--market-up);'))
  assert(plain.includes('.app :is('+scope+') .neg,\n.app .daily-report .rp-quotes .loss,\n.app .daily-report .rp-hero[data-btc-move=down] .rp-chart>div>span,\n.app .dashboard .move .num[data-market-direction=down] {\n  --red:var(--market-down); background-color:var(--market-down-surface);'))
  assert.match(palette,/@media \(forced-colors:active\) \{\s*:root \{\s*--focus:Highlight; --market-up:CanvasText; --market-down:CanvasText;\s*--market-down-surface:transparent;/)
  assert.match(css,/--market-down-surface:var\(--bg\)/)
  const blanket=/(?:^|[},])\s*\.app\s+(?:\.(?:pos|neg)\b|:is\(\s*\.(?:pos|neg)\b)/m
  for(const prior of [
    '.app :is(.neg,.daily-report .loss) { --red:var(--market-down) }',
    '.app :is( .pos, .neg ) { color:red }',
    '.first {}\n.app .neg { color:red }',
  ]) assert.match(prior,blanket)
  assert.doesNotMatch(plain,blanket)
  assert(load('report.jsx').includes('const direction=signedReadingDirection(m.move)'))
  assert(load('report.jsx').includes('data-btc-move={signedReadingDirection('))
  assert.match(plain,/\.rp-hero \.rp-chart>div>span \{ color:var\(--mt\) \}/)
  assert.match(load('replay.jsx'),/resultClass = status => status==='符合' \? 'pos' : status==='背离' \? 'neg'/)
  assert.match(plain,/\.learning :is\(\.lr-ok,\.lr-green\) \{ color:var\(--teal\) \}/)
})

test('primary action, keyboard emphasis and hover do not require color-mix',()=>{
  assert.equal(tokens.action,'fcd535')
  assert.equal(tokens.emphasis,'f0b90b')
  assert.equal(tokens['action-ink'],'202630')
  const rgb=hex=>hex.match(/../g).map(pair=>parseInt(pair,16))
  const panel=rgb(tokens.panel)
  const hover=rgb(tokens.action).map((v,i)=>Math.round(v*.8+panel[i]*.2).toString(16).padStart(2,'0')).join('')
  assert.equal(tokens['action-hover'],hover)
  assert.match(css,/--action-hover:#[\da-f]{6};/)
  atLeast('action-ink','action-hover',4.5)
  assert.match(load('styles.css'),/\.boardSave:hover:not\(:disabled\) \{ background:var\(--action-hover\); color:var\(--action-ink\) \}/)
  assert.match(palette,/\.lr-next:hover:not\(:disabled\) \{ background:var\(--action-hover\) \}/)
  for(const surface of ['bg','panel','surface','input','selected']) atLeast('emphasis',surface,3)
})

test('market graphic roles share the reference inks without coloring each asset by its sign',()=>{
  const board=load('dashboardView.jsx')
  assert.match(board,/const sparkDirection=last\(s\)>last\(s,1\) \? 'up' : last\(s\)<last\(s,1\) \? 'down' : undefined/)
  assert.match(board,/const readingDirection=signedReadingDirection\(status\.delta\)/)
  assert.match(board,/data-market-direction=\{readingDirection\}/)
  assert.match(board,/<Sparkline color=\{color\} values=\{status\.points\.slice\(-32\)/)
  const home=load('homeChart.jsx')
  assert.match(home,/const flowColor=value=>Number\.isFinite\(value\) && value!==0\s*\? value>0 \? 'var\(--market-up\)' : 'var\(--market-down\)' : colors\.flow/)
  assert.match(home,/fill=\{flowColor\(bar\.value\)\}/)
  assert.match(home,/Number\.isFinite\(value\)&&value!==0\?'homeFlowMark':undefined/)
  assert.match(load('historyChart.jsx'),/data-market-flow=\{bar && seriesId==='etf'\?'':undefined\}/)
  assert.match(palette,/\.historyChart\[data-market-flow\] \[role="img"\]\[_echarts_instance_\] svg\s+:is\(path,rect\):is\(\[fill="#2ebd85" i\],\[fill="#f6465d" i\],\[fill="#787e89" i\]\) \{ fill:CanvasText \}/)
  assert.match(home,/stroke=\{seriesColors\[i\]\}/)
  const similar=load('similar.jsx')
  assert.match(similar,/const direction=v>0\?'up':v<0\?'down':undefined/)
  assert.match(similar,/background:direction\?'var\(--market-'\+direction\+'\)':'#adbed1'/)
  assert.match(palette,/\.app \.goldPair \.pairMove i \{ background:var\(--market-up\) \}/)
})

test('archival quote and chart captions classify verified nonzero signed numbers only',()=>{
  const examples=[
    ['+1.17%','up'],['-0.87%','down'],['−2.00 bp','down'],['+ 1,500.05 百万美元','up'],
    ['+1,250.0 M','up'],['−12,750.04 B','down'],['+.005%','up'],['−.007 基点','down'],
    ['+000.000%'],['-0.00 bp'],['−0%'],[0],['0.00%'],['—'],[''],[undefined],[null],
    ['+—'],['- 未收录'],['+12,34%'],['+Infinity'],['1.1%'],['？'],['+1% 后补说明'],
  ]
  for(const [value,direction] of examples) assert.equal(signedReadingDirection(value),direction,String(value))
})

test('market ink uses the actual displayed precision without modifying change calculations',()=>{
  const cases=[
    [signed(-0),undefined,'-0.00%'],
    [signed(0),undefined,'0.00%'],
    [signed(-0.002435467576459322),undefined,'-0.00%'],
    [signed(0.002435467576459322),undefined,'+0.00%'],
    [signed(-0.002435467576459322,6),'neg','-0.002435%'],
    [signed(0.002435467576459322,6),'pos','+0.002435%'],
    [change({unit:'%',points:[['2026-12-10',0],['2026-12-11',-0]]}),undefined,'-0.00 bp'],
    [signed(NaN),undefined,'—'],
  ]
  for(const [text,tone,expected] of cases) {
    assert.equal(text,expected)
    assert.equal(signedReadingClass(text),tone)
  }
  assert.match(load('home.jsx'),/flow && record\?signedReadingClass\(amount\):undefined/)
  assert.match(load('home.jsx'),/flow\?'flowUnit':signedReadingClass\(delta\)/)
  assert.match(load('home.jsx'),/className=\{signedReadingClass\(value\)\}/)
  assert.match(load('observationView.jsx'),/className=\{signedReadingClass\(r\.delta\)\}/)
  assert.match(load('similar.jsx'),/className=\{signedReadingClass\(signed\(result\.change\)\)\}/)
})

function nativeEtfOptions() {
  const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const vendor=html.split('<script id="tidal-chart-runtime" type="module">')[1].split('</script>')[0]
  const end=vendor.lastIndexOf('{\n  const script=document.getElementById')
  assert(end>0)
  const maker=runInNewContext(vendor.slice(0,end)+'\ncreateTidalChartRuntime',
    {console,performance,setTimeout,clearTimeout,setInterval,clearInterval})
  const runtime=maker((table,entries)=>{
    for(const key of Object.keys(entries))Object.defineProperty(table,key,{get:entries[key],enumerable:true})
  })
  const start=html.indexOf('function Xg('),last=html.indexOf('function h3(',start)
  assert(start>=0&&last>start)
  const z9=runInNewContext(html.slice(start,last)+'\nZ9',{r2:{jsx:(tag,props)=>props},Zg:'Zg',tidalGetChartRuntime:()=>runtime})
  return {runtime,z9}
}

test('actual ETF renderer treats historic zero, signed zero and missing as neutral',()=>{
  const {runtime,z9}=nativeEtfOptions()
  const raw=JSON.parse(readFileSync(process.env.TIDAL_NAV_STORE
    ? join(process.env.TIDAL_NAV_STORE,'market.json')
    : new URL('../public/store/market.json',import.meta.url),'utf8'))
  const parsed=readMarketSeries(raw)
  const actual=observation('etf',parsed.etf,Date.parse(raw.asOf)+6e4).points.slice(-1800)
  const firstZero='2025-06-19'
  assert(actual.some(([day,value])=>day===firstZero&&value===0))
  assert(actual.filter(([,value])=>value===0).length>=16)
  const synthetic=[
    ['2026-12-08',0.0000001],['2026-12-09',0],['2026-12-10',-0],
    ['2026-12-11',null],['2026-12-12',-0.0000001],
  ]
  for(const points of [actual,synthetic]){
    const values=points.map(([,value])=>value)
    const params={dates:points.map(([day])=>day),values:[values],labels:['ETF'],colors:['#38d5b3'],unit:'百万美元',formatValue:String}
    assert.equal(z9(params).option.series[0].itemStyle.color,'#38d5b3')
    const chart=runtime.init(null,null,{renderer:'svg',ssr:true,width:390,height:330})
    try {
      const opts=z9({...params,bar:true}).option
      const callback=opts.series[0].itemStyle.color
      for(const x of [null,undefined,NaN,Infinity,-Infinity,'12']) assert.equal(callback({value:x}),'#787e89')
      chart.setOption({animation:false,...opts})
      const series=chart.getModel().getSeries()[0], data=series.getData()
      assert.equal(data.count(),values.length)
      values.forEach((value,i)=>{
        const color=value>0?'#2ebd85':value<0?'#f6465d':'#787e89'
        const tip=series.formatTooltip(i,true).blocks[0]
        assert.equal(data.getItemVisual(i,'style').fill,color,points[i][0])
        assert.equal(tip.markerColor,color,points[i][0])
        if(value===null) assert(tip.value==null||Number.isNaN(tip.value))
        else assert(tip.value===value)
      })
    }finally { chart.dispose() }
  }
})

test('learning focus takes the shared focus ink without changing secondary treatment',()=>{
  const page=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
  const shell=page.split('/* TIDAL_CSS_START */')[0]
  // The older selector is more specific than the generic body rule.
  // Its width and offset still compose with the scoped new color.
  assert.match(shell,/\.learning button:focus-visible,\.learning a:focus-visible,\.learning textarea:focus-visible,\.learning input:focus-visible,\.learning select:focus-visible\{outline:2px solid var\(--lg\);outline-offset:2px\}/)
  const rings=[...palette.matchAll(/\.app \.learning :is\(button,a,textarea,input,select\):focus-visible\s*\{([^{}]+)\}/g)]
  assert.deepEqual(rings.map(([,rule])=>rule.trim()),['outline-color:var(--focus)'])
  assert.match(palette,/\.app \.learning\s*\{\s*--lg:var\(--accent\);/)
  assert.match(css,/--focus:var\(--emphasis\)/)
  assert.equal(tokens.emphasis,'f0b90b')
  assert.equal(tokens.accent,'d7dce5')
  assert.match(palette,/@media \(forced-colors:active\) \{\s*:root \{\s*--focus:Highlight;/)
})
