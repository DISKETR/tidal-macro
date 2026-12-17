import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

// #25 still consumes the original single Pages release token. Do not import
// a later atomic hash protocol to exercise C on this parent.
export function chartLegacyFixture(dir='public/store') {
  const marketByName=new Map(['market','news','calendar'].map(key=>[key,readFileSync(join(dir,key+'.json'))]))
  const marker=JSON.parse(readFileSync(join(dir,'version.json')))
  assert.equal(typeof marker.hash,'string')
  let changed=false
  function set(key,data) {
    assert.equal(key,'market')
    marketByName.set(key,Buffer.from(JSON.stringify(data)))
    changed=true
  }
  function body(key) {
    if(key==='version'){
      const hash=changed ? createHash('sha256').update(marketByName.get('market')).digest('hex') : marker.hash
      return Buffer.from(JSON.stringify({hash,built:marker.built}))
    }
    assert(marketByName.has(key))
    return marketByName.get(key)
  }
  return {body,set,fulfill:(route,key)=>route.fulfill({contentType:'application/json; charset=utf-8',body:body(key)})}
}

// Execute the actual shipped legacy refresh function, isolated from React and
// HTTP. The browser test exercises the full product, incl. the committed DOM.
export async function createChartLegacyRefresh(html=readFileSync('public/index.html','utf8')) {
  const begin='async function A(M=!1){'
  const after='(0,C0.useEffect)(()=>{A();'
  assert.equal(html.split(begin).length,2)
  assert.equal(html.split(after).length,2)
  const start=html.indexOf(begin),end=html.indexOf(after,start)
  assert(end>start)
  const body=html.slice(start,end)
  const module='export async function refresh({beginSync,w,location,navigator,fetch,Ei,u,f,d,h,v,S,Di,manual}) {\n'+body+'\nreturn A(manual)\n}'
  return (await import('data:text/javascript;base64,'+Buffer.from(module).toString('base64'))).refresh
}

export async function acceptLegacyChartBatch(refresh,fixture,previous,{manual=false}={}){
  const next={...previous}
  const requests=[]
  const version={current:previous.version.hash}
  const signal=new AbortController().signal
  const install=key=>fn=>{next[key]=fn(next[key])}
  await refresh({beginSync:()=>({signal,active:()=>true}),w:version,
    location:{protocol:'https:'},navigator:{onLine:true},
    fetch:async (key,options)=>{
      assert.equal(options.signal,signal)
      assert.equal(options.cache,'no-store')
      const raw=fixture.body(key)
      requests.push({key,raw})
      return new Response(raw)
    },
    Ei:key=>key,u:previous.market,f:install('market'),d:install('news'),h:install('calendar'),
    v:local=>{next.local=local},S:()=>{},Di:true,manual})
  next.version={hash:version.current}
  return {next,requests}
}
