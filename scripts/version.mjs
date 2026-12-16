import fs from 'node:fs/promises'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {checkedReportHash} from '../lib/restoreReports.js'
let reportHash
const dir='public/store/'
const hash=createHash('sha256')
const files={}
const names=['market','news','calendar','report']
for(const p of await fs.readdir('public'))assert(['store','index.html','.nojekyll'].includes(p))
for(const p of await fs.readdir(dir))assert([...names,'version'].map(k=>k+'.json').includes(p))
for(const k of names){
 const raw=await fs.readFile(dir+k+'.json')
 const v=JSON.parse(raw)
 hash.update(raw)
 if(k!=='report') files[k]=createHash('sha256').update(raw).digest('hex')
 if(k==='market') {
  assert(v.series?.btc?.points?.length>5 && v.series?.eth?.points?.length>5 && Number.isFinite(Date.parse(v.asOf)))
  if(Date.now()-Date.parse(v.asOf)>45*60000)console.warn('::warning::Market refresh delayed. Using latest saved quotes.')
 }else if(k==='report'){
  assert(v.reports?.[0]?.sections?.length===7)
  reportHash=await checkedReportHash(dir,raw)
 }else{
  assert(v.items?.length>0)
  if(!Object.values(v.sources).some(src=>src.ok)) console.warn('::warning::No fresh '+k+' sources. Showing saved data.')
 }
}
const meta={hash:hash.digest('hex'),files,reportHash,built:new Date().toISOString()}
await fs.writeFile(dir+'version.json',JSON.stringify(meta))
console.log('Checked all snapshots',meta)
