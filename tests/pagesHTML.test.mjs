import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {pagesHTML} from '../scripts/pages-html.mjs'

const original=readFileSync('public/index.html','utf8')
const shipped=pagesHTML(original)
const sha=data=>createHash('sha256').update(data).digest('hex')

test('Pages only removes the large embedded faces and switches the two UI font stacks',()=>{
  const faces=/@font-face\{font-family:MacroHan;[^}]+\}/g
  const stacks=/--ui-font:[^;}]+/g
  assert.equal(original.match(faces).length,2)
  assert.doesNotMatch(shipped,faces)
  assert.equal(shipped.match(stacks).length,2)
  for(const stack of shipped.match(stacks)) {
    assert.match(stack,/system-ui,.*"PingFang SC".*"Microsoft YaHei".*"Noto Sans CJK SC".*,sans-serif$/)
    assert.doesNotMatch(stack,/url\(|MacroHan/)
  }
  // Includes the original data, both scripts, chart engine, report archives,
  // numeric fonts, tabular-nums, vendor licenses and stock history images.
  assert.equal(sha(shipped.replace(stacks,'')),sha(original.replace(faces,'').replace(stacks,'')))
  assert(gzipSync(original).length-gzipSync(shipped).length>2_000_000)
})

test('unexpected font payloads or declarations stop the Pages transform',()=>{
  for(const html of [shipped,original.replace('base64,d09GMg','base64,a09GMg'),
    original.replace(':root{--ui-font:',':root{--other-font:'),
    original.replace('</head>','<style>@font-face{font-family:MacroHan;}</style></head>')])
    assert.throws(()=>pagesHTML(html))
})

function fixture(t) {
  const cwd=realpathSync(mkdtempSync(join(tmpdir(),'tidal-pages-html-')))
  t.after(()=>rmSync(cwd,{force:true,recursive:true}))
  for(const dir of ['scripts','public/store'])mkdirSync(join(cwd,dir),{recursive:true})
  for(const name of ['scripts/pages-html.mjs','scripts/version.mjs','public/.nojekyll'])
    copyFileSync(name,join(cwd,name))
  const html=join(cwd,'public/index.html')
  const file=k=>join(cwd,'public/store',k+'.json')
  const names=['market','news','calendar','report']
  for(const k of names)copyFileSync('public/store/'+k+'.json',file(k))
  const bytes=names.map(k=>readFileSync(file(k)))
  const run=env=>{
    writeFileSync(html,original)
    const child=spawnSync(process.execPath,['scripts/version.mjs'],{cwd,env,encoding:'utf8',timeout:15_000})
    assert.ifError(child.error)
    return child
  }
  const official={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'DISKETR/tidal-macro',GITHUB_REPOSITORY_ID:'1496372932',
    GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:'DISKETR/tidal-macro/.github/workflows/pages.yml@refs/heads/main',
    GITHUB_WORKFLOW:'Refresh and publish Macro',GITHUB_JOB:'build',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_WORKSPACE:cwd}
  return {cwd,run,official,file,html,names,bytes}
}

test('both production triggers preserve the public file list and four-file snapshot checksums',t=>{
  const {cwd,run,official,file,html,names,bytes}=fixture(t)
  const workflow=readFileSync('.github/workflows/pages.yml','utf8')
  assert(workflow.includes('\nname: '+official.GITHUB_WORKFLOW+'\n'))
  assert(workflow.includes('node scripts/version.mjs'))
  for(const event of ['schedule','workflow_dispatch']) {
    const child=run({...official,GITHUB_EVENT_NAME:event})
    assert.equal(child.status,0,child.stderr)
    assert(child.stdout.includes(sha(shipped)))
    assert.equal(sha(readFileSync(html)),sha(shipped))
    assert.deepEqual(readdirSync(join(cwd,'public')).sort(),['.nojekyll','index.html','store'])
    assert.deepEqual(readdirSync(join(cwd,'public/store')).sort(),[...names,'version'].map(k=>k+'.json').sort())
    const version=JSON.parse(readFileSync(file('version')))
    assert.equal(version.hash,sha(Buffer.concat(bytes)))
    assert.equal(version.reportHash,sha(bytes[3]))
    assert.deepEqual(version.files,Object.fromEntries(names.slice(0,3).map((k,i)=>[k,sha(bytes[i])])))
    for(const [i,k] of names.entries())assert.equal(sha(readFileSync(file(k))),sha(bytes[i]))
  }
})

test('local checks, other jobs and failed data validation never rewrite the offline HTML',t=>{
  const {run,official,file,html}=fixture(t)
  for(const env of [{},...Object.keys(official).map(key=>({...official,[key]:'other'}))]) {
    const child=run(env)
    assert.equal(child.status,0,child.stderr)
    assert.equal(sha(readFileSync(html)),sha(original))
  }
  const marker=readFileSync(file('version'))
  writeFileSync(file('news'),'{}')
  const child=run(official)
  assert.equal(child.status,1)
  assert.equal(sha(readFileSync(html)),sha(original))
  assert.deepEqual(readFileSync(file('version')),marker)
})
