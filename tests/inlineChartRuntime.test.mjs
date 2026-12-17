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

test('six focused series keep the real SVG engine’s axes, raw values and overlap geometry',async()=>{
  const {transform}=await import('esbuild')
  const source=readFileSync(new URL('../ui/chartSeriesFocus.jsx',import.meta.url),'utf8')
  const {code}=await transform(source,{loader:'jsx',format:'esm'})
  const {traceColors}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
  const {renderer}=inlineRealm(), api=renderer.get()
  const keys=['btc','nasdaq','gold','usd','eth','spx']
  const values=[[0,1,2,1,4],[0,5,-1,3,1],[0,-3,-1,8,2],[0,5,-1,3,1],[0,6,null,5,7],[0,-1,3,2,9]]
  const dates=['2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-12']
  const palette=['#38d5b3','#f4bd66','#809bff','#c79bff','#7dd3fc','#ed7895']
  const samePaint=palette.map((color,i)=>i===3?palette[1]:color)
  function render(colors) {
    const chart=renderer.init(null,null,{renderer:'svg',ssr:true,width:480,height:270})
    try{
      // Same observed line options that the product passes to ECharts;
      // y limits stay on auto so remapping palette cannot hide a scale change.
      chart.setOption({animation:false,grid:{containLabel:true},
        xAxis:{type:'category',data:dates},yAxis:{type:'value'},tooltip:{trigger:'axis'},
        series:keys.map((name,i)=>({name,type:'line',showSymbol:false,smooth:false,data:values[i],
          lineStyle:{width:i===0?2.25:1.65,color:colors[i]},
          areaStyle:i===0?{color:new api.graphic.LinearGradient(0,0,0,1,[
            {offset:0,color:colors[i]+'32'},{offset:1,color:colors[i]+'01'},
          ])}:undefined
        })),
      })
      const svg=chart.renderToSVGString()
      const pathAttrs=[...svg.matchAll(/<path\b[^>]*>/g)].map(([path])=>Object.fromEntries(
        [...path.matchAll(/([\w-]+)="([^"]+)"/g)].map(([,key,value])=>[key,value])))
        .filter(path=>[2.25,1.65].includes(Number(path['stroke-width'])))
      assert.match(svg,/<linearGradient/)
      const ticks=[...svg.matchAll(/<text\b[^>]*>([^<]+)<\/text>/g)].map(([,text])=>text)
      const option=chart.getOption(), actualSeries=chart.getModel().getSeries()
      return {pathAttrs,ticks,coordinates:dates.map((date,i)=>[
        chart.convertToPixel({xAxisIndex:0},date),
        ...values.map(row=>row[i]===null?'missing':chart.convertToPixel({yAxisIndex:0},row[i]))
      ]),series:JSON.stringify(option.series.map(s=>({name:s.name,data:s.data}))),tooltip:option.tooltip[0].trigger,
      readouts:actualSeries.map(s=>dates.map((_,i)=>{
        const item=s.formatTooltip(i,true).blocks[0]
        return [item.name,item.value] // Marker paint may vary; the actual tooltip value may not.
      }))}

    } finally {chart.dispose()}
  }
  const fingerprint=({ticks,coordinates,series,tooltip,readouts})=>JSON.stringify({ticks,coordinates,series,tooltip,readouts})
  const unmodified=render(palette), unmodifiedGeometry=unmodified.pathAttrs.map(p=>p.d)
  const ordinary=render(traceColors(keys,palette,null,'usd'))
  const shapes=chart=>chart.pathAttrs.map(({class:instanceClass,...shape})=>{
    // ZRender gives each SSR instance its own class namespace; it isn't geometry or paint.
    assert.match(instanceClass,/^zr\d+-cls-\d+$/)
    return shape
  })
  assert.equal(fingerprint(ordinary),fingerprint(unmodified),'regular data, axes and readouts stay unchanged')
  assert.deepEqual(shapes(ordinary),shapes(unmodified),'regular rendering stays unchanged')
  assert.equal(unmodifiedGeometry[1],unmodifiedGeometry[3],'two synthetic assets intentionally coincide')
  assert.equal(unmodifiedGeometry[4].match(/M/g)?.length,2,'real missing value separates the two observed runs')
  assert.equal(unmodified.coordinates[2][5],'missing')
  assert(unmodified.readouts[4][2][1]==null||Number.isNaN(unmodified.readouts[4][2][1]))
  for(const paint of [palette,samePaint]) {
    for(const theme of [{canvas:'#ffffff',ink:'#000000'},{canvas:'#000000',ink:'#ffffff'}]){
      const all=render(traceColors(keys,paint,theme)), allPaths=all.pathAttrs
      assert.equal(allPaths.length,6)
      assert.deepEqual(allPaths.map(p=>p.d),unmodifiedGeometry)
      assert.equal(fingerprint(all),fingerprint(unmodified),'all tracks keep data, axes, scale and named readouts')
      if(paint===samePaint)assert.equal(allPaths[1].stroke,allPaths[3].stroke,'same-colored overlapping paths')
      for(const [i,key] of keys.entries()){
        const focused=render(traceColors(keys,paint,theme,key)), focusedPaths=focused.pathAttrs
        assert.equal(fingerprint(focused),fingerprint(unmodified),key+' data, axes, scale and tooltip contract')
        assert.deepEqual(focusedPaths.map(p=>p.d),unmodifiedGeometry,key+' observed geometry and order')
        const fullInk=focusedPaths.map((p,index)=>({index,stroke:p.stroke,opacity:Number(p['stroke-opacity']||1)}))
          .filter(p=>p.stroke===theme.ink&&p.opacity===1)
        assert.deepEqual(fullInk.map(p=>p.index),[i],key+' one physically opaque focus stroke, even when traces coincide')
        if(i!==0)assert.notEqual(focusedPaths[0].stroke,theme.ink,key+' first faded fill and line behind focus')
        for(let j=1;j<focusedPaths.length;j++)if(j!==i)
          assert.equal(Number(focusedPaths[j]['stroke-opacity']),.1,key+' nonfocus curves use transparent same ink')
      }
    }
  }
})
