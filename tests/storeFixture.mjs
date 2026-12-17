import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'

const names=['market','news','calendar','report']
const json=value=>Buffer.from(JSON.stringify(value))
const sha=raw=>createHash('sha256').update(raw).digest('hex')

// Read the exact artifacts from the running suite's isolated site, including
// an imported Mac snapshot if explicitly selected by that suite.
export function storedPublication(root='.') {
  return publicationAt(join(root,'public/store'))
}

export function publicationAt(dir) {
  const read=name=>readFileSync(join(dir,name+'.json'))
  return {raw:Object.fromEntries(names.map(name=>[name,read(name)])),meta:JSON.parse(read('version'))}
}

// Tests that intentionally publish coherent replacement data must serve its
// bytes and the marker for those same bytes, not disable digest checks. Other
// files keep their original representation. A test may still inject a late,
// missing or mismatched response by intercepting its exact request.
export function storeFixture(publication=storedPublication()) {
  const overrides=new Map()
  let marker,built=publication.meta.built
  function body(name) {
    if (name!=='version') {
      assert(names.includes(name),name)
      return overrides.get(name) || publication.raw[name]
    }
    if (!marker) {
      const raw=names.map(body)
      const hash=createHash('sha256')
      for (const part of raw) hash.update(part)
      const marketAt=JSON.parse(raw[0]).asOf, newsAt=JSON.parse(raw[1]).checked
      marker=json({...publication.meta,built,hash:hash.digest('hex'),marketAt,newsAt,
        freshAt:Date.parse(marketAt)<Date.parse(newsAt)?marketAt:newsAt,
        files:Object.fromEntries(names.slice(0,-1).map((key,i)=>[key,sha(raw[i])])),
        reportHash:sha(raw[3])})
    }
    return marker
  }
  const date=()=>{
    const time=Date.parse(built)
    assert(Number.isFinite(time),'a complete fixture has a known original build time')
    return new Date(time).toUTCString()
  }
  const fulfill=(route,name)=>route.fulfill({contentType:'application/json; charset=utf-8',headers:{Date:date()},body:body(name)})
  return {
    body,fulfill,date,
    setBuilt(value) {
      built=value
      marker=null
    },
    set(name,value) {
      assert(names.includes(name),name)
      overrides.set(name,json(value))
      marker=null
    },
    reset(name) {
      assert(names.includes(name),name)
      overrides.delete(name)
      marker=null
    },
    async install(page,base,{bodies=true}={}) {
      const store=new URL('store/',base)
      const filename=url=>url.origin===store.origin && url.pathname.startsWith(store.pathname)
        && /^(market|news|calendar|report|version)\.json$/.exec(url.pathname.slice(store.pathname.length))?.[1]
      await page.route(url=>!!filename(url),route=>{
        const name=filename(new URL(route.request().url()))
        return name==='version' || (bodies && overrides.has(name))?fulfill(route,name):route.fallback()
      })
    }
  }
}
