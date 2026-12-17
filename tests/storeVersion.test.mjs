import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {publicationAt} from './storeFixture.mjs'

const source=readFileSync('scripts/version.mjs','utf8')
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor
// Exact publisher code with a recording in-memory filesystem. Do not run
// the real pipeline, checkout, publication, source files or wall clock.
const core=source.replace(/^import (?:fs from 'node:fs\/promises'|\{createHash\} from 'node:crypto'|assert from 'node:assert\/strict')\s*$/gm,'')
assert(!/^import /m.test(core),'the version script must not start a new publication or issue writer')
const version=new AsyncFunction('fs','createHash','assert','Date','console','process',core)
const collected=publicationAt(process.env.TIDAL_NAV_STORE || 'public/store')
const names=['market','news','calendar','report']
const output='public/store/version.json'
const now='2026-12-16T03:25:30.123Z'
const sha=raw=>createHash('sha256').update(raw).digest('hex')
const localDate=class extends Date {
  constructor(...args){super(...(args.length?args:[now]))}
  static now(){return Date.parse(now)}
}
function memory({files=names.map(k=>k+'.json').concat('version.json'),report=collected.raw.report,
  root=['store','index.html','.nojekyll'],flagError='ENOENT'}={}) {
  const writes=[],reads=[],probes=[],errors=[],exits=[],inputs={...collected.raw,report}
  const fs={
    async lstat(path) {
      assert.equal(path,'.tidal-report-carry-pending','only the actual workspace stop flag is looked up in the ordinary case')
      probes.push(path)
      throw Object.assign(new Error('in-memory flag observation, not a public diagnostic'),{code:flagError})
    },
    async readdir(path){return path==='public'?root:path==='public/store/'?files:assert.fail(path)},
    async readFile(path){
      const key=/^public\/store\/(market|news|calendar|report)\.json$/.exec(path)?.[1]
      assert(key,path)
      reads.push(path)
      return inputs[key]
    },
    async writeFile(path,bytes){writes.push([path,bytes])}
  }
  const output={warn(){},log(){},error(message){errors.push(message)}}
  const runtime={env:Object.freeze({}),exit(status){
    exits.push(status)
    throw Object.assign(new Error('recorded version exit'),{status})
  }}
  return {writes,reads,probes,errors,exits,inputs,run:()=>version(fs,createHash,assert,localDate,output,runtime)}
}
test('raw originals preserve the legacy aggregate and receive exactly three slice digests and an independent report SHA',async()=>{
  const m=memory()
  const copied=Object.fromEntries(names.map(k=>[k,Buffer.from(m.inputs[k])]))
  await m.run()
  assert.deepEqual(m.probes,['.tidal-report-carry-pending'])
  assert.deepEqual(m.errors,[])
  assert.deepEqual(m.exits,[])
  assert.deepEqual(m.reads,names.map(k=>'public/store/'+k+'.json'))
  assert.equal(m.writes.length,1)
  const [path,body]=m.writes[0], meta=JSON.parse(body)
  assert.equal(path,output)
  assert.equal(meta.hash,sha(Buffer.concat(names.map(k=>copied[k]))),'legacy aggregate is byte-for-byte compatible')
  assert.equal(meta.hash,collected.meta.hash,'the actual frozen legacy release aggregate still matches')
  assert.equal(meta.built,now)
  assert.deepEqual(Object.keys(meta).sort(),['built','files','hash','reportHash'])
  assert.deepEqual(meta.files,Object.fromEntries(names.slice(0,3).map(k=>[k,sha(copied[k])])))
  assert.equal(meta.reportHash,sha(copied.report))
  assert.deepEqual(m.inputs,copied)
})
test('existing paths and validations refuse extra inputs, public roots and incomplete report',async()=>{
  for(const config of [
    {files:['unapproved.json']},
    {root:['store','index.html','cache']},
    {report:Buffer.from('{"reports":[]}')},
  ]) {
    const m=memory(config)
    await assert.rejects(m.run())
    assert.deepEqual(m.writes,[])
  }
})

test('failure to observe the fixed stop flag is not ordinary absence and never writes a version',async()=>{
  const m=memory({flagError:'EACCES'})
  await assert.rejects(m.run(),{message:'recorded version exit',status:1})
  assert.deepEqual(m.probes,['.tidal-report-carry-pending'])
  assert.deepEqual(m.exits,[1])
  assert.equal(m.errors.length,1)
  assert.match(m.errors[0],/^::error title=REPORT_CARRY_VERSION::/)
  assert.doesNotMatch(m.errors[0],/in-memory flag observation/)
  assert.deepEqual(m.reads,[])
  assert.deepEqual(m.writes,[])
})
