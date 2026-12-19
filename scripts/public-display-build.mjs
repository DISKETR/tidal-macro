import {readFile,writeFile,rm} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {build} from 'esbuild'

const knownFile=new URL('../content/public-stock-display.json',import.meta.url)
const outputPath=new URL('../public/stocks-frame.html',import.meta.url)
const pagesProd='https://disketr.github.io'
const canonicalOrigin=(raw,testBuild)=>{
  if(typeof raw!=='string'||raw.length>159||!/^[\x21-\x7e]+$/.test(raw))return null
  try{
    const url=new URL(raw)
    if(url.protocol!=='https:'||url.origin!==raw||url.port&&(!testBuild||!/^\d{4,5}$/.test(url.port)||Number(url.port)<1024)||url.username||url.password||
       !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname)||url.hostname.split('.').some(x=>x.startsWith('xn--'))||
       /(?:^|\.)(?:localhost|local|internal|onion|invalid)$/.test(url.hostname)||
       /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname))return null
    return url
  } catch{return null}
}
export function validatePublicDisplayConfig(input,{testBuild=false}={}){
  const day=input?.dailyFixture===true,directory=input?.directoryFixture===true
  const handshake=input?.protocol==='parent-v2'
  const keys=['origin','pagesOrigin','fixture',...(day?['dailyFixture']:[]),...(directory?['directoryFixture']:[]),
    ...(handshake?['protocol','directory']:[])]
  assert(input&&Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k)))
  if(handshake)assert(input.origin&&input.pagesOrigin&&typeof input.directory==='boolean'&&!directory&&!day,
    'the no-referrer relay has a separate reviewed list capability')
  assert(!(day||directory)||testBuild&&input.fixture===true,'extra display scopes require the isolated, explicitly opted-in fixture')
  if(input.origin===null&&input.pagesOrigin===null&&input.fixture===false)return Object.freeze({...input})
  const remote=canonicalOrigin(input.origin,testBuild),pages=canonicalOrigin(input.pagesOrigin,testBuild)
  assert(remote&&pages&&remote.origin!==pages.origin,'display and Pages origins must be exact, distinct HTTPS names')
  if(testBuild){
    assert(input.fixture===true&&[remote,pages].every(url=>url.hostname.endsWith('.test')),'isolated HTTPS fixture only')
  }else{
    assert(handshake&&input.fixture===false&&pages.origin===pagesProd&&!remote.hostname.endsWith('.test')&&
      !/(^|\.)(github\.io|pages\.dev|workers\.dev|example|localhost|local)$/.test(remote.hostname)&&
      remote.hostname.split('.').every(v=>v.length<=63&&!v.startsWith('-')&&!v.endsWith('-'))&&
      /[a-z]$/.test(remote.hostname)&&
      remote.hostname!==pages.hostname&&!remote.hostname.endsWith('.'+pages.hostname)&&!pages.hostname.endsWith('.'+remote.hostname))
  }
  return Object.freeze({...input})
}
export async function publicDisplaySettings() {
  const testBuild=process.env.TIDAL_PUBLIC_STOCK_ISOLATED_TEST==='1'
  if(testBuild){
    // This build switch is executed only inside checkout-local test setup;
    // the deployed page has no URL/localStorage/bootstrap toggle.
    assert(process.env.TIDAL_PUBLIC_STOCK_TEST_DIRECTORY===new URL('../',import.meta.url).pathname.slice(0,-1)&&
      /^\/tmp\/tidal-public-display-(?:ui|fixture)\./.test(process.env.TIDAL_PUBLIC_STOCK_TEST_DIRECTORY),'test fixture cannot modify a normal checkout')
  }
  return validatePublicDisplayConfig(JSON.parse(await readFile(knownFile,'utf8')),{testBuild})
}
const cspHash=s=>'sha256-'+createHash('sha256').update(s,'utf8').digest('base64')
export async function buildPublicDisplayBridge(config,{check=false}={}){
  if(!config.origin){
    // Preserve the publishing allowlist in the default build. A dormant
    // wrapper is not necessary and must not accidentally contain test hosts.
    if(check)await assert.rejects(readFile(outputPath),{code:'ENOENT'})
    else await rm(outputPath,{force:true})
    return ''
  }
  const css='html,body,#display-frames{margin:0;width:100%;height:100%;overflow:hidden;background:#202630}iframe{border:0;position:absolute;inset:0;width:100%;height:100%;background:#202630}.staged{visibility:hidden;pointer-events:none}'
  let html='<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>独立公开价格图</title>'
  {
    const module=await build({stdin:{contents:`import {startPagesDisplayBridge} from './publicDisplayBridge.js';startPagesDisplayBridge(${JSON.stringify(config)})`,
      resolveDir:new URL('../ui/',import.meta.url).pathname,loader:'js'},write:false,bundle:true,minify:true,
      target:'es2022',charset:'utf8',format:'iife'})
    const js=module.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')
    const policy=`default-src 'none'; script-src '${cspHash(js)}'; style-src '${cspHash(css)}'; connect-src 'none'; frame-src ${config.origin}; object-src 'none'; form-action 'none'; base-uri 'none'`
    html+=`<meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer"></head><body><main id="display-frames"></main><style>${css}</style><script>${js}</script></body></html>\n`
  }
  if(config.protocol==='parent-v2'){
    // The existing Pages artifact admits only index.html and the data store.
    // Keep the same-origin wrapper in srcdoc, with no extra public URL or referrer.
    if(check)await assert.rejects(readFile(outputPath),{code:'ENOENT'})
    else await rm(outputPath,{force:true})
    return Buffer.from(html,'utf8').toString('base64')
  }
  if(check)assert.equal(await readFile(outputPath,'utf8'),html,'public display bridge is outdated')
  else await writeFile(outputPath,html)
}
