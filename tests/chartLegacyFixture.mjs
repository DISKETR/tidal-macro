import assert from 'node:assert/strict'
import {webcrypto} from 'node:crypto'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {atlas} from '../content/atlas.ts'
import {publicationAt,storeFixture} from './storeFixture.mjs'

// Preserve the original C fixture bytes, replacing only a controlled market
// slice; a corresponding full receipt is needed in the refresh candidate.
export function chartLegacyFixture(dir='public/store') {
  return storeFixture(publicationAt(dir))
}

// Read the actual shipped outer caller and its generated hook, never a
// parallel reimplementation. Real raw bytes drive the existing C formula
// assertions. The browser driver remains a separate real-render test.
export async function createChartLegacyRefresh(html=readFileSync('public/index.html','utf8')) {
  const begin='const {refresh:A,notice:syncNotice}=views.useSnapshotRefresh({'
  const after='(0,C0.useEffect)(()=>{A();'
  assert.equal(html.split(begin).length,2)
  assert.equal(html.split(after).length,2)
  const start=html.indexOf(begin), end=html.indexOf(after,start)
  assert(end>start)
  const wire=html.slice(start,end)
  const source=html.split('/* TIDAL_UI_START */')[1]?.split('/* TIDAL_UI_END */')[0]
  assert(source)
  return ({beginSync,location,navigator,fetch,Ei,u,c,p,f,d,h,v,S,Di,manual})=>{
    const stores=[]
    const React={createElement(){},useRef:current=>{const box={current};stores.push(box);return box},
      useState:init=>[typeof init==='function'?init():init,()=>{}]}
    const context=vm.createContext({beginSync,location,navigator,fetch,Ei,GC:u,ZC:c,YC:p,f,d,h,v,S,Di,
      URL,URLSearchParams,TextEncoder,TextDecoder,AbortController,Event,crypto:webcrypto,
      setTimeout,clearTimeout,console,window:{dispatchEvent(){}},manual})
    const app=vm.runInContext(source+';TidalUI',context)
    context.views=app.createViews({React,indicators:atlas,events:app.events,pages:{},links:{},replay:{}})
    const startRefresh=vm.runInContext(wire+'\nA(manual)',context)
    return Promise.resolve(startRefresh).then(()=>{
      const state=stores.find(ref=>ref.current?.previous?.market)
      assert(state,'the real shipped useSnapshotRefresh receipt state is exercised')
      return state.current.previous.version
    })
  }
}
export async function acceptLegacyChartBatch(refresh,fixture,previous,{manual=false}={}) {
  const next={...previous}
  const requests=[]
  const signal=new AbortController().signal
  const install=key=>value=>{next[key]=structuredClone(value)}
  const mark=await refresh({beginSync:()=>({signal,active:()=>true,generation:1}),
    location:new URL('http://127.0.0.1/tidal-macro/'),navigator:{onLine:true},
    fetch:async (key,options)=>{
      assert(options.signal instanceof AbortSignal && !options.signal.aborted)
      assert.equal(options.cache,'no-store')
      assert.equal(options.redirect,'error')
      assert.equal(options.mode,'same-origin')
      const raw=fixture.body(key)
      requests.push({key,raw})
      return new Response(raw,{headers:{Date:fixture.date()}})
    },
    Ei:key=>key,u:previous.market,c:previous.news,p:previous.calendar,
    f:install('market'),d:install('news'),h:install('calendar'),v:local=>{next.local=local},S:()=>{},Di:true,manual})
  next.version=mark
  return {next,requests}
}
