import fs from 'node:fs/promises'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const dir='public/store/'
const hash=createHash('sha256')
const files={}
let reportHash
const names=['market','news','calendar','report']
let carried
function stopCarry(error) {
 const reason=error?.code==='REPORT_CARRY_HELD'?error.message:'无法加载异常沿用版本保护'
 console.error('::error title=REPORT_CARRY_VERSION::'+reason+'。不覆盖已发布版本。')
 process.exit(1)
}
// The fixed workspace flag remains a stop signal even if the runner
// environment was stripped. Plain local callers need no carry module.
try {
 let pending
 try {pending=await fs.lstat('.tidal-report-carry-pending')} catch(error) {
  if(error.code!=='ENOENT') throw error
 }
 const env=process.env
 const observedProof=Boolean(pending) || Object.hasOwn(env,'TIDAL_REPORT_CARRY_SHA256')
 const runnerHint=env.RUNNER_TEMP && env.GITHUB_RUN_ID && env.GITHUB_RUN_ATTEMPT
 if(observedProof || runnerHint) {
  const {readReportCarryHandoff}=await import('./reportCarry.mjs')
  carried=await readReportCarryHandoff(dir)
  // A missing hint is ordinary; a known stop signal disappearing while
  // importing/re-reading its evidence may never re-enter the ordinary lane.
  if(observedProof && !carried) throw Object.assign(
    new Error('已观察到的异常沿用标识在核验前消失'),{code:'REPORT_CARRY_HELD'})
 }
} catch(error) {stopCarry(error)}
for(const p of await fs.readdir('public'))assert(['store','index.html','.nojekyll'].includes(p))
for(const p of await fs.readdir(dir))assert([...names,'version'].map(k=>k+'.json').includes(p))
for(const k of names){
 const raw=carried ? carried.bytes[k] : await fs.readFile(dir+k+'.json')
 const v=JSON.parse(raw)
 hash.update(raw)
 const digest=createHash('sha256').update(raw).digest('hex')
 if(k==='report') reportHash=digest
 else files[k]=digest
 if(k==='market') {
  assert(v.series?.btc?.points?.length>5 && v.series?.eth?.points?.length>5 && Number.isFinite(Date.parse(v.asOf)))
  if(Date.now()-Date.parse(v.asOf)>45*60000)console.warn('::warning::Market refresh delayed. Using latest saved quotes.')
 }else if(k==='report'){
  assert(v.reports?.[0]?.sections?.length===7)
 }else{
  assert(v.items?.length>0)
  if(!Object.values(v.sources).some(src=>src.ok)) console.warn('::warning::No fresh '+k+' sources. Showing saved data.')
 }
}
const meta={hash:hash.digest('hex'),files,reportHash,built:new Date().toISOString()}
if (carried) {
 try {meta.reportCarry=await carried.write(meta)} catch(error) {stopCarry(error)}
} else await fs.writeFile(dir+'version.json',JSON.stringify(meta))
console.log('Checked all snapshots',meta)

// Only the disposable Pages checkout gets the smaller delivery copy. Keep
// npm run check, the offline dashboard and the Mac importer byte-identical.
const env=process.env
if(env.GITHUB_ACTIONS==='true' && env.GITHUB_REPOSITORY==='DISKETR/tidal-macro' &&
   env.GITHUB_REPOSITORY_ID==='1496372932' && env.GITHUB_REF==='refs/heads/main' &&
   env.GITHUB_WORKFLOW_REF==='DISKETR/tidal-macro/.github/workflows/pages.yml@refs/heads/main' &&
   env.GITHUB_WORKFLOW==='Refresh and publish Macro' && env.GITHUB_JOB==='build' &&
   ['schedule','workflow_dispatch'].includes(env.GITHUB_EVENT_NAME) && env.GITHUB_WORKSPACE===process.cwd()) {
 const {pagesHTML}=await import('./pages-html.mjs')
 const path='public/index.html'
 const stat=await fs.lstat(path)
 assert(stat.isFile() && stat.nlink===1,'Expected a regular checkout of the dashboard')
 const html=pagesHTML(await fs.readFile(path,'utf8'))
 await fs.writeFile(path,html)
 console.log('Pages index.html',Buffer.byteLength(html),'bytes, sha256',createHash('sha256').update(html).digest('hex'))
}
