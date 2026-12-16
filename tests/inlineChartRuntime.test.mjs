import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {runInNewContext} from 'node:vm'

const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8')
function between(text,first,last){
  const a=text.indexOf(first)
  assert(a>=0&&text.indexOf(first,a+first.length)<0)
  const b=text.indexOf(last,a+first.length)
  assert(b>=a+first.length)
  return text.slice(a+first.length,b)
}
const vendor=between(html,'<script id="tidal-chart-runtime" type="module">','</script>')
const adapter=between(html,'/* TIDAL_CHART_ADAPTER_START */','/* TIDAL_CHART_ADAPTER_END */')
const marker='tidalChartFactory'
const clock={setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{}}

function inlineRealm(onRegister){
  const script={}
  const document={
    getElementById(id){assert.equal(id,'tidal-chart-runtime');return script},
    createElement:()=>null,
  }
  let registered=0
  const gy=(target,names)=>{
    registered++
    onRegister?.()
    for(const key of Object.keys(names))Object.defineProperty(target,key,{get:names[key],enumerable:true})
  }
  // Run the actual shipped modules in separate test realms: the only bridge
  // between them is the same script node, not evaluation of app-supplied text.
  runInNewContext(vendor,{document,...clock})
  const handoff=Object.getOwnPropertyDescriptor(script,marker)
  assert.equal(typeof handoff?.value,'function')
  assert.equal(handoff.enumerable,false)
  assert.equal(handoff.configurable,true)
  const renderer=runInNewContext(adapter+'\n;({get:tidalGetChartRuntime,init:pD})',{document,gy})
  assert.equal(Object.hasOwn(script,marker),false)
  return {renderer,registered:()=>registered}
}

test('independent inline chart source keeps the complete licensed engine and original script order',()=>{
  const stock=between(vendor,'/* TIDAL_CHART_VENDOR_START */','/* TIDAL_CHART_VENDOR_END */')
  assert.equal(Buffer.byteLength(stock),556445)
  assert.equal(createHash('sha256').update(stock).digest('hex'),'01ea7c10eefdd94d56776956bbe4509a15b1c550a2a58c7f56d1d2c7e64c0b8c')
  assert(stock.endsWith('V9([bv,Iv,Jv,ig,cg,xg,_g,Yg]);'))
  const scripts=[...html.matchAll(/<script([^>]*)>[\s\S]*?<\/script>/g)].map(([,a])=>a)
  assert.deepEqual(scripts,[' id="tidal-market" type="application/json"',
    ' id="tidal-chart-runtime" type="module"',' type="module"'])
  assert(html.includes('/*! Bundled license information:'))
  assert.equal(html.split('new (tidalGetChartRuntime().graphic.LinearGradient)(').length,2)
  assert.equal(html.split('n=pD(r.current,void 0,{renderer:"svg"})').length,2)
})

test('a real SVG engine stays unstarted until a chart needs it; then real sync geometry and gradient share one instance',()=>{
  const f=inlineRealm()
  assert.equal(f.registered(),0)
  const api=f.renderer.get()
  const gradient=new api.graphic.LinearGradient(0,0,0,1,[{offset:0,color:'#335577'},{offset:1,color:'#112233'}])
  assert.equal(gradient.colorStops[1].color,'#112233')
  assert.equal(f.registered(),2)
  const chart=f.renderer.init(null,null,{renderer:'svg',ssr:true,width:460,height:253})
  assert.equal(f.renderer.get(),api)
  assert.equal(f.registered(),2)
  try{
    chart.setOption({
      animation:false,grid:{left:47,right:20,top:20,bottom:46},
      xAxis:{type:'category',data:['A','B','C','D']},yAxis:{type:'value',min:-5,max:35},
      dataZoom:[{type:'inside',start:0,end:100},{type:'slider',start:0,end:100}],
      series:[
        {type:'line',data:[1,null,4,2],areaStyle:{color:gradient},markLine:{data:[{yAxis:2}]}},
        {type:'bar',data:[2,-4,6,9]},
        {type:'candlestick',data:[[10,14,8,21],[14,12,5,25],[12,14,7,22],[14,16,2,29]]},
      ],
    })
    assert.equal(chart.getWidth(),460)
    assert.equal(chart.getHeight(),253)
    const svg=chart.renderToSVGString()
    assert.match(svg,/<svg[^>]+width="460"[^>]+height="253"/)
    assert.match(svg,/<path/)
    assert.match(svg,/<linearGradient/)
    const x1=chart.convertToPixel({xAxisIndex:0},'A'),x4=chart.convertToPixel({xAxisIndex:0},'D')
    assert(Number.isFinite(x1)&&Number.isFinite(x4)&&x4>x1)
    assert.equal(chart.getModel().getSeries().length,3)
    assert(chart.getModel().getComponent('dataZoom',1))
  }finally{chart.dispose()}
})

test('a failed engine registration remains a single explicit failure, not a retry or blank success',()=>{
  const broken=new Error('registration failed')
  const f=inlineRealm(()=>{throw broken})
  assert.equal(f.registered(),0)
  assert.throws(()=>f.renderer.get(),e=>e===broken)
  assert.throws(()=>f.renderer.init(),e=>e===broken)
  assert.equal(f.registered(),1)
})
