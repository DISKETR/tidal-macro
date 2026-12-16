import assert from 'node:assert/strict'
import test from 'node:test'
import {homeChartGeometry,tinyFlowReadout} from '../ui/homeChartGeometry.js'
import {e8BrowserCases} from './homeChartGeometryFixture.mjs'

const close=(a,b,label)=>assert(Math.abs(a-b)<=1e-6,label+': '+a+' ≠ '+b)
const narrow=(text,size)=>[...text].reduce((w,c)=>w+(/^[\x00-\x7F]$/.test(c)?.56:1)*size,0)
const days=['2025-12-29','2025-12-30','2026-01-02','2026-01-03','2026-01-04','2026-01-05']
const draw=(input={})=>homeChartGeometry({width:275,height:208,dates:days,values:[[0,3,4,null,-2,2]],
  kind:'percent',measure:narrow,...input})

test('X07: real E8 desktop/mobile two plots, original font and coordinates, full points/columns',()=>{
  for (const r of e8BrowserCases) {
    const plot=homeChartGeometry({...r.raw,width:r.width,height:r.height,measure:(text,size,axisBox)=>{
      assert.equal(size,r.fontSize)
      const measured=(axisBox?r.axisBox:r.measure)[text]
      assert(Number.isFinite(measured),'not measured by E8: '+text)
      return measured
    }})
    for(const k of ['x','y','width','height'])close(plot.plot[k],r.grid[k],r.area+' '+k)
    assert.deepEqual(plot.domain,r.domain)
    r.xPos.forEach((v,i)=>close(plot.xs[i],v,r.area+' x '+i))
    r.ys.forEach((row,j)=>row.forEach((v,i)=>v==null
      ? assert.equal(plot.ys[j][i],v) : close(plot.ys[j][i],v,r.area+' y '+i)))
    close(plot.baseY,r.y0,r.area+' zero')
    if (r.bars) {
      assert.equal(plot.bars.length,30)
      for(const [i,b] of r.bars.entries()){
        if(!b) assert.equal(plot.bars[i],null)
        else for(const k of ['x','y','width','height'])close(plot.bars[i][k],b[k],r.area+' bar '+i+' '+k)
      }
      assert(plot.bars[0].x<plot.plot.x,'edge column itself remains full-width')
    } else {
      assert.deepEqual(r.raw.dates,['2026-12-08','2026-12-09','2026-12-10',
        '2026-12-11','2026-12-14','2026-12-15'])
      assert.equal(r.raw.values[0][3],-.7761)
      assert.match(r.tooltip,/2026-12-11\n比特币\n-0.7761%/)
    }
  }
})

test('X07: equidistant across years and weekends, caps no valid point, preserves holes',()=>{
  const dates=Array.from({length:1825},(_,i)=>new Date(Date.UTC(2021,0,1)+i*86400000).toISOString().slice(0,10))
  const values=Array.from({length:6},(_,j)=>dates.map((_,i)=>i%43===0?null:(i-100)*(.5+j)))
  const initial=structuredClone({dates,values})
  const r=draw({dates,values})
  assert.deepEqual({dates,values},initial)
  assert.equal(r.xs.length,1825)
  assert.equal(r.ys.length,6)
  assert.equal(r.ys[3].length,1825)
  const step=r.plot.width/(dates.length-1)
  for(let i=1;i<r.xs.length;i++) close(r.xs[i]-r.xs[i-1],step,'sample spacing')
  for(let i=0;i<dates.length;i++){
    close(r.xs[i],r.plot.x+i*step,'index')
    assert.equal(r.ys[5][i]===null,i%43===0)
  }
  const labels=r.axis.x.filter(t=>t.visible)
  assert.equal(labels[0].label,dates[0])
  assert.equal(labels.at(-1).label,dates.at(-1))
  for(let i=1;i<labels.length;i++) {
    const a=labels[i-1], b=labels[i]
    assert(b.x-a.x>=(narrow(a.label,11)+narrow(b.label,11))/2)
  }
})

test('X07: sigma and near-constant returns stay on distinct ticks; original zero/gaps remain',()=>{
  const sigma=draw({kind:'sigma',values:[[0,0,0,0,0,0]]})
  assert.deepEqual(sigma.domain,[0,1.2])
  assert.deepEqual(sigma.axis.y.map(v=>v.label),['0σ','0.3σ','0.6σ','0.9σ','1.2σ'])
  assert(sigma.ys[0].every(y=>y===sigma.baseY))
  const pct=draw({values:[[0,.0001,-.0001,null,.0002,0]]})
  assert.deepEqual(pct.domain,[-.0001,.0002])
  assert.deepEqual(pct.axis.y.map(v=>v.label),['-0.0001%','0%','0.0001%','0.0002%'])
  assert.equal(pct.ys[0][0],pct.baseY)
  assert.equal(pct.ys[0][3],null)
  assert.equal(pct.ys[0][5],pct.baseY)
})

test('X07: ETF preserves real zero/missing and draws positive or negative raw-zero bars safely',()=>{
  for(const values of [[[150,150.001,null,149.999,150,151]], [[-150,-150.001,null,-149.999,-150,-151]]]){
    const r=draw({kind:'flow',height:152,values})
    assert.equal(r.bars[2],null)
    assert.equal(r.bars[0].width,18)
    assert.equal(r.bars[0].x,r.plot.x-9)
    assert(r.bars[0].y>=r.plot.y && r.bars[0].y+r.bars[0].height<=r.plot.y+r.plot.height)
    assert(values[0][0]>0 ? r.baseY>r.plot.y+r.plot.height : r.baseY<r.plot.y)
    assert.notEqual(r.axisLineY,r.baseY)
  }
  const cross=draw({kind:'flow',height:152,values:[[-100,0,10,0,null,250]]})
  assert.equal(cross.axisLineY,cross.baseY)
  assert.equal(cross.bars[1].height,0)
  assert.equal(cross.bars[1].value,0)
  assert.equal(cross.bars[4],null)
  assert(cross.bars[0].y>=cross.baseY)
  assert(cross.bars[2].y<cross.baseY)
})

test('X07: maintain the exact scale while disambiguating very close abbreviated axes',()=>{
  for(const values of [[[109500,109800,110100,110700,110400,111300]], [[0,1e-9,null,2e-9,3e-9,0]]]){
    const r=draw({kind:'flow',height:152,values})
    assert.deepEqual(r.domain,values[0][1]>1?[109500,111500]:[0,3e-9])
    assert.equal(new Set(r.axis.y.map(t=>t.label)).size,r.axis.y.length)
    assert(r.axis.y.every(t=>t.visible))
  }
  assert.equal(draw({dates:days.slice(0,1)}),null)
  assert.equal(draw({width:0}),null)
  assert.equal(draw({values:[[null,null]]}),null)
})

test('X07: show every real date even when all ETF flows are below fixed-axis rounding',()=>{
  const dates=['2025-12-30','2025-12-31','2026-01-02']
  const values=[[0,1e-12,2e-12]]
  const r=draw({width:346,height:152,kind:'flow',dates,values})
  assert(r,'the finite ETF data must have geometry and an x axis')
  assert.deepEqual(r.axis.x.filter(t=>t.visible).map(t=>t.index),[0,1,2])
  assert.equal(r.bars[0].height,0)
  assert(r.bars[1].height>0)
  assert(r.bars[2].height>r.bars[1].height)
  assert.deepEqual(r.bars.map(b=>b.value),values[0])
  assert(r.bars[2].y<r.baseY)
})

test('X07: tiny ETF plots retain both signs, exact amounts and gaps including subnormal values',()=>{
  for (const tiny of [1e-12,1e-200,Number.MIN_VALUE]) {
    const amounts=[-tiny,-0,null,tiny,2*tiny,tiny]
    const values=[amounts]
    const original=structuredClone(values)
    const r=draw({kind:'flow',width:275,height:152,values})
    assert.deepEqual(values,original)
    assert(r.domain[0]<=-tiny && r.domain[1]>=2*tiny)
    assert(r.axis.x.some(t=>t.visible&&t.index===days.length-1))
    assert(r.bars[0].y>=r.baseY && r.bars[0].height>0)
    assert.equal(r.bars[1].height,0)
    assert(Object.is(r.bars[1].value,-0))
    assert.equal(r.bars[2],null)
    assert(r.bars[3].y<r.baseY && r.bars[3].height>0)
    assert.equal(r.bars[3].value,tiny)
    assert.equal(r.bars[4].value,2*tiny)
    assert(r.bars[4].height>r.bars[3].height)
    assert(r.axis.y.every(t=>Number.isFinite(t.value)&&Number.isFinite(t.y)))
    assert(r.axis.y.every(t=>narrow(t.label,10)<=r.plot.x-8))
    assert.equal(new Set(r.axis.y.map(t=>t.label)).size,r.axis.y.length)
    assert.equal(Number(tinyFlowReadout(-tiny)),-tiny)
    assert.equal(Number(tinyFlowReadout(tiny)),tiny)
  }
  const partlyRounded=draw({kind:'flow',height:152,values:[[-1e-12,0,6e-11,null,0,6e-11]]})
  assert(partlyRounded.bars[0].height>0,'a tiny outflow cannot be rounded out of a small inflow plot')
  assert.equal(tinyFlowReadout(-0),null)
  assert.equal(tinyFlowReadout(null),null)
  assert.equal(tinyFlowReadout(1e-8),null,'published precision keeps the legacy tooltip formatter')
  assert.equal(tinyFlowReadout(123.456),null)
})
