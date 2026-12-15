import assert from 'node:assert/strict'
import {test} from 'node:test'
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {publicStudy} from '../scripts/study-cases.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const input='content/study-cases.json'
const raw=readFileSync(join(root,input),'utf8')
const encode=data=>JSON.stringify(data,null,2)+'\n'
const bad=/Unapproved public study data/

test('public study uses the reviewed author and three exact first-party post links',()=>{
  const {profile,cases}=publicStudy(raw)
  assert.equal(profile,'https://www.binance.com/zh-CN/square/profile/Square-Creator-4e7146870')
  assert.deepEqual(cases.map(r=>[r.asset,r.source]),[
    ['WLD','https://www.binance.com/zh-CN/square/post/1073744'],
    ['DYM','https://www.binance.com/zh-CN/square/post/3826226637378'],
    ['BTC','https://www.binance.com/zh-CN/square/post/999495']
  ])
  assert.match(cases[0].summary,/做多 WLD.*止损/)
  assert.equal(cases[1].summary,'作者在正文中说，自己在 DYM 合约上线前买入现货。')
  assert.match(cases[1].exercise.answer,/合约是否成交、方向如何，都需要单独的证据/)
  assert.match(cases[2].summary,/挂了单.*价格提醒/)
})

test('reject unknown fields, malformed structures, unreviewed prose and URL variants',()=>{
  function reject(edit) {
    const data=JSON.parse(raw)
    edit(data,data.cases[0],data.cases[0].exercise)
    assert.throws(()=>publicStudy(encode(data)),bad)
  }
  for (const key of ['notes','trades','account','quote','clip','image','token','course','path','unknown','__proto__']) {
    for(const depth of [0,1,2]) reject((...levels)=>{
      Object.defineProperty(levels[depth],key,{value:{private:true},enumerable:true})
    })
  }
  reject(data=>{data.cases=null})
  reject(data=>data.cases.pop())
  reject(data=>data.cases.reverse())
  reject((_,row)=>{row.exercise=[row.exercise]})
  reject((_,row)=>{row.summary={html:'text'}})
  reject((_,row)=>{delete row.title})
  reject((data,row)=>{row.source=data.cases[1].source})
  for(const value of ['?token=fixture','#private','/../profile','/','%2F','\n',' ']){
    reject(data=>{data.profile+=value})
    reject((_,row)=>{row.source+=value})
  }
  for(const url of ['http://www.binance.com/zh-CN/square/post/1073744',
    'https://www.binance.com@invalid.example/zh-CN/square/post/1073744',
    'https://www.binance.com.invalid.example/zh-CN/square/post/1073744',
    'javascript:void(0)','file:///tmp/fixture','/api/clip','../store/report.json']){
    reject(data=>{data.profile=url})
    reject((_,row)=>{row.source=url})
  }
  for(const text of ['<b>html</b>','</script>','&lt;','“原文”','"quoted"','私有笔记',
    'TOKEN','/tmp/fixture','a\u200bb','https://invalid.example/','多'.repeat(100)]){
    reject((_,row)=>{row.summary=text})
    reject((_,row)=>{row.title=text})
    reject((_,row,exercise)=>{exercise.answer=text})
    reject((_,row,exercise)=>{exercise.question=text})
  }
  assert.throws(()=>publicStudy(raw.replace('"asset":','"asset": "hidden", "asset":')),bad)
  assert.throws(()=>publicStudy('{"unclosed":'),bad)
})

test('the real build stops before writing or logging a rejected nested field',()=>{
  const tmp=mkdtempSync(join(root,'.study-test-'))
  try {
    const data=JSON.parse(raw)
    const marker='fixture-not-for-output'
    data.cases[1].exercise.notes={secret:marker}
    for(const file of ['scripts/build-ui.mjs','scripts/study-cases.mjs',input,'public/index.html'])
      cpSync(join(root,file),join(tmp,file))
    const path=join(tmp,'public/index.html')
    const previous=readFileSync(path,'utf8')
    assert(!previous.includes(marker))
    writeFileSync(join(tmp,input),encode(data))
    const result=spawnSync(process.execPath,[join(tmp,'scripts/build-ui.mjs')],{cwd:root,encoding:'utf8'})
    assert.notEqual(result.status,0)
    assert.match(result.stderr,bad)
    assert(!(result.stderr+result.stdout).includes(marker))
    assert.equal(readFileSync(path,'utf8'),previous)
  } finally { rmSync(tmp,{recursive:true,force:true}) }
})
