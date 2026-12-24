import test from 'node:test'
import assert from 'node:assert/strict'
import {createTrackingStore,readStudyNotes,trackingKey,trackingState,trackingTime} from '../ui/tracking.js'

const start=Date.parse('2026-12-24T15:59:25.012Z')
const deadline=Date.parse('2026-12-24T16:00Z')
const source={kind:'stock',id:'MU'}
const watch={type:'watch',target:'MU',source}
const note={type:'note',target:'MU',text:'仅供本机的笔记'}
const original={type:'judgment',target:'MU',source,benchmark:'SOXX 同日收盘',
  evidence:'  观察日 12/23\n未见新增证据。  ',judgment:'仅记录原判断。',invalidation:'收盘失去相对强度',
  reviewAt:'2026-12-25T00:00'}
const follow={type:'review',result:'continue',conclusion:'  第一次追加\n保留全文 ',nextAt:'2026-12-26T09:05'}
const close={type:'review',result:'closed',conclusion:'结案，原判断失效。'}

function fixture() {
  const values=new Map(),writes=[]
  let queue=Promise.resolve(),now=start
  const raw=()=>values.get(trackingKey)??null
  const storage=()=>({getItem:key=>values.get(key)??null})
  // Supply a deterministic transaction queue in Node. The browser suite
  // exercises real IndexedDB and its cross-process transaction ordering.
  function transaction(write,visit) {
    const result=queue.then(()=>{
      let next
      const value=visit(raw(),data=>{assert.equal(write,true);next=data})
      if (next!==undefined) {
        writes.push(trackingKey)
        if (next===null) values.delete(trackingKey)
        else values.set(trackingKey,next)
      }
      return value
    })
    queue=result.catch(()=>{})
    return result
  }
  const sent=[]
  const tab=(overrides={})=>createTrackingStore({transaction,clock:()=>now,
    channel:()=>({postMessage:value=>sent.push(value),close(){}}),...overrides})
  const store=tab()
  return {values,writes,storage,tab,store,raw,sent,
    setTime:ms=>now=ms,
    async save(action) {
      const result=await store.write(await store.read(),action)
      assert.equal(result.ok,true,result.error)
      return result
    },
    async reject(action,reason) {
      const before=raw(),count=writes.length
      const result=await store.write(await store.read(),action)
      assert.equal(result.ok,false)
      assert.match(result.error,reason)
      assert.equal(raw(),before)
      assert.equal(writes.length,count)
    }}
}

test('a new profile is empty and read-only until an explicit save',async()=>{
  const f=fixture()
  const {ok,error,watches,notes,judgments}=await f.store.read()
  assert.deepEqual({ok,error,watches,notes,judgments},{ok:true,error:'',watches:[],notes:[],judgments:[]})
  assert.deepEqual(readStudyNotes(f.storage),{ok:true,error:'',notes:[]})
  assert.deepEqual(f.writes,[])
})

test('freeze original text, creation time and first deadline, then append and close across reloads',async()=>{
  const f=fixture()
  const {id,snapshot}=await f.save({...original,id:'injected',createdAt:0,reviews:[close]})
  const record=snapshot.judgments[0]
  assert.notEqual(id,'injected')
  assert.equal(record.createdAt,start)
  assert.equal(record.reviewAt,deadline)
  for (const field of ['target','benchmark','evidence','judgment','invalidation']) assert.equal(record[field],original[field])
  assert.throws(()=>record.source.id='NVDA',TypeError)
  assert.throws(()=>record.judgment='replace',TypeError)
  assert.throws(()=>record.reviews.push(close),TypeError)
  assert.deepEqual(trackingState(record,deadline-1),{status:'open',nextAt:deadline})
  assert.deepEqual(trackingState(record,deadline),{status:'due',nextAt:deadline})
  f.setTime(deadline+234)
  const {snapshot:second}=await f.save({...follow,id,createdAt:0,evidence:'edit',reviewAt:0})
  const nextAt=Date.parse('2026-12-26T01:05Z')
  const review={createdAt:deadline+234,result:'continue',nextAt,conclusion:follow.conclusion}
  assert.deepEqual(second.judgments,[{...record,reviews:[review]}])
  assert.deepEqual(trackingState(second.judgments[0],nextAt-1),{status:'open',nextAt})
  assert.deepEqual(trackingState(second.judgments[0],nextAt),{status:'due',nextAt})
  f.setTime(nextAt)
  await f.save({...close,id})
  const reloaded=(await f.tab().read()).judgments[0]
  assert.deepEqual(reloaded,{...record,reviews:[review,{createdAt:nextAt,result:'closed',nextAt:null,conclusion:close.conclusion}]})
  assert.deepEqual(trackingState(reloaded,nextAt+1000),{status:'closed',nextAt:null})
  await f.reject({...follow,id},/已结案/)
  await f.reject({type:'edit',id},/不支持/)
})

test('Beijing calendar minutes round-trip across midnight and leap days, including a UTC host',async()=>{
  const f=fixture()
  assert.equal(trackingTime(start),'2026-12-24T23:59')
  assert.equal(trackingTime(deadline),'2026-12-25T00:00')
  for (const ms of [null,undefined,NaN,Infinity,-1,9e15]) assert.equal(trackingTime(ms),'')
  for (const reviewAt of [deadline,null,undefined,'','2026-12-24T23:59','2027-02-29T08:30',
    '2026-12-25T24:00','2026-12-25T02:60','2026-12-25T00:00Z','2026-12-25T00:00:00',
    '2026-12-25T08:00+08:00','2026-12-25','2026-2-25T06:00','2027-04-31T10:30'])
    await f.reject({...original,reviewAt},/复查时间/)
  const {snapshot}=await f.save({...original,reviewAt:'2028-02-29T00:00'})
  assert.equal(snapshot.judgments[0].reviewAt,Date.parse('2028-02-28T16:00Z'))
})

test('reviews require a conclusion, an open record, a real clock and a future follow-up',async()=>{
  const f=fixture()
  const {id}=await f.save(original)
  await f.reject({...follow,id:'gone'},/不存在/)
  await f.reject({...follow,id,conclusion:' \t'},/复查结论/)
  await f.reject({...follow,id,result:'other'},/结案/)
  f.setTime(start-1)
  await f.reject({...follow,id},/时钟/)
  f.setTime(deadline)
  for (const nextAt of ['2026-12-25T00:00','2026-12-25T02:65','',null])
    await f.reject({...follow,id,nextAt},/下次复查时间/)
  await f.save({...follow,id})
  f.setTime(deadline-1)
  await f.reject({...close,id},/时钟/)
})

test('required fields reject blanks, non-text and excessive lengths without truncation',async()=>{
  const f=fixture()
  for (const [field,max] of Object.entries({target:80,text:1500,benchmark:160,evidence:1500,judgment:1500,invalidation:1500})) {
    const action=field==='text' ? note : original
    for (const value of [false,null,{},'\n ','长'.repeat(max+1)]) await f.reject({...action,[field]:value},/填写|最多/)
    const {snapshot}=await f.save({...action,[field]:'长'.repeat(max)})
    assert.equal((field==='text' ? snapshot.notes : snapshot.judgments)[0][field].length,max)
  }
})

test('duplicate watches are rejected, independent notes retain their order, deletion is exact and confirmed',async()=>{
  const f=fixture()
  const {id}=await f.save(watch)
  await f.reject({...watch,target:' mu '},/已在观察清单/)
  const first=await f.save(note)
  const second=await f.save({...note,text:'同主题第二条'})
  const judgment=await f.save(original)
  assert.deepEqual(judgment.snapshot.notes.map(row=>row.id),[second.id,first.id])
  const remove={type:'delete',id,list:'watches',confirmed:true}
  await f.reject({...remove,confirmed:'yes'},/确认/)
  await f.reject({...remove,list:'__proto__'},/确认/)
  await f.reject({...remove,list:'judgments'},/找不到/)
  await f.save(remove)
  assert.deepEqual((await f.store.read()).notes,judgment.snapshot.notes)
  assert.deepEqual((await f.store.read()).judgments,judgment.snapshot.judgments)
  for (const row of [first,second]) await f.save({...remove,id:row.id,list:'notes'})
  await f.save({...remove,id:judgment.id,list:'judgments'})
  assert.equal(f.raw(),null)
})

test('only recognized public identities and market window fields survive, separating simultaneous releases',async()=>{
  const f=fixture()
  const market={kind:'market',id:'us10y',days:30,deskDay:'2026-12-21'}
  const pce={kind:'release',id:'bea-pce-2026-11-25'}
  for (const source of [null,watch.source,market,{...market,deskDay:null},pce,
    {...pce,id:'bea-gdp-2026-11-25'},{...pce,id:'auto-pce-2026-12-23'}]) {
    const result=await f.save({...original,source,url:'not-an-approved-field'})
    assert.deepEqual(result.snapshot.judgments[0].source,source)
    assert.doesNotMatch(f.raw(),/not-an-approved-field/)
  }
  for (const source of ['MU',[],{},false,{kind:'stock',id:'FAKE'},{kind:'stock',id:'MU?memo=private'},
    {...watch.source,query:'secret'},{...pce,id:'bea-pce-2026-02-29'},{...pce,id:'auto-cpi-2026-12-23'},
    {...pce,id:'release:bea-pce-2026-11-25'},{...market,id:'constructor'},{...market,days:15},
    {...market,deskDay:'2026-02-30'},{...market,on:'secret'}])
    await f.reject({...note,source},/来源/)
})

test('legacy notes are opt-in read-only, and favorites, dashboard and replay data stay isolated',async()=>{
  const f=fixture()
  const legacy={passed:[1],checks:[],course:1,notes:{
    '2026-12-22':'旧笔记','2026-12-23 · 课程':'  旧笔记正文  ','2026-12-24':'\n'}}
  const keys=['macro-study.v1','tidal.public.favorites.v1','tidal-macro:dashboard','hypous22','signals:us22']
  for (const key of keys) f.values.set(key,key===keys[0] ? JSON.stringify(legacy) : 'unchanged')
  const before=new Map(f.values)
  assert.deepEqual(readStudyNotes(f.storage),{ok:true,error:'',notes:[
    {target:'2026-12-23 · 课程',text:'  旧笔记正文  '},{target:'2026-12-22',text:'旧笔记'}]})
  const {id,snapshot}=await f.save(note)
  assert.deepEqual(snapshot.notes.map(item=>item.text),[note.text])
  assert.doesNotMatch(f.raw(),/旧笔记/)
  await f.save({type:'delete',list:'notes',id,confirmed:true})
  assert.deepEqual(f.values,before)
  assert.deepEqual(f.writes,[trackingKey,trackingKey])
  for (const bad of ['{','null','{"notes":[]}','{"notes":{"__proto__":"x"}}','{"notes":{"date":{}}}']) {
    f.values.set(keys[0],bad)
    assert.equal(readStudyNotes(f.storage).ok,false)
    assert.equal(f.values.get(keys[0]),bad)
    assert.equal((await f.store.read()).ok,true)
  }
})

test('malformed, oversize or incompatible data never silently becomes a writable empty store',async()=>{
  const f=fixture()
  for (const bad of ['', 'null','[]','{}','{','{"version":2}',' '.repeat(2_000_001)]) {
    f.values.set(trackingKey,bad)
    assert.equal((await f.store.read()).ok,false)
    await f.reject(note,/损坏/)
  }
})

test('validate persisted review chronology, closed state, unique IDs, field types and extra keys',async()=>{
  const f=fixture()
  const {id}=await f.save(original)
  await f.save(watch)
  f.setTime(deadline)
  await f.save({...follow,id})
  f.setTime(deadline+1)
  await f.save({...close,id})
  const valid=f.raw()
  for (const mutate of [
    (row,data)=>data.extra=true,(row,data)=>data.notes={},(row,data)=>data.watches[0].id=row.id,
    (row,data)=>data.watches.push({...data.watches[0],id:crypto.randomUUID()}),
    row=>row.id='private',row=>row.target=' ',row=>row.reviewAt=row.createdAt,
    row=>row.reviewAt++,row=>row.source.url='private',row=>row.evidence={},
    row=>row.reviews[0].nextAt=deadline,row=>row.reviews[0].result='closed',
    row=>row.reviews[1].createdAt-=2,
    row=>row.reviews[1].nextAt=deadline,row=>row.reviews[1].conclusion='',
    row=>row.reviews.push(row.reviews[1])
  ]) {
    const data=JSON.parse(valid)
    mutate(data.judgments[0],data)
    f.values.set(trackingKey,JSON.stringify(data))
    await f.reject(note,/损坏/)
  }
})

test('permission denial, quota failure and transaction abort never report success or broadcast changes',async()=>{
  const f=fixture()
  const denied=()=>{throw new DOMException('private detail','SecurityError')}
  assert.equal(readStudyNotes(denied).ok,false)
  const blocked=f.tab({transaction:denied})
  const current=await blocked.read()
  assert.equal(current.ok,false)
  assert.equal((await blocked.write(current,watch)).ok,false)
  for (const [name,reason] of [['QuotaExceededError',/空间不足/],['AbortError',/权限/],
    ['VersionError',/版本/],['NotFoundError',/损坏/],['InvalidStateError',/其他页面/]]) {
    const store=f.tab({transaction:(write,visit)=>{
      const result=visit(null,()=>{})
      if (write) {
        assert.equal(result.ok,true)
        throw new DOMException('private detail',name)
      }
      return result
    }})
    const failed=await store.write(await store.read(),note)
    assert.equal(failed.ok,false)
    assert.match(failed.error,reason)
    assert.doesNotMatch(failed.error,/private detail/)
  }
  assert.deepEqual(f.sent,[])
})

test('two simultaneous tab writes cannot overwrite a newer note or revive deleted content',async()=>{
  const f=fixture(),other=f.tab()
  const one=await f.store.read(),two=await other.read()
  const [first,second]=await Promise.all([f.store.write(one,watch),other.write(two,note)])
  assert.equal(first.ok,true)
  assert.equal(second.ok,false)
  assert.match(second.error,/更新/)
  assert.deepEqual(first.snapshot,second.snapshot)
  const saved=await other.write(second.snapshot,note)
  assert.equal(saved.ok,true)
  const stale=await other.read()
  await f.save({type:'delete',list:'watches',id:first.id,confirmed:true})
  assert.equal((await other.write(stale,original)).ok,false)
  assert.equal((await other.write({...await other.read()},original)).ok,false)
  assert.equal((await other.read()).watches.length,0)
  assert.equal((await other.read()).notes.length,1)
  assert.deepEqual(f.writes,[trackingKey,trackingKey,trackingKey])
})

test('stale deletion is rejected even if another tab retained the original record ID',async()=>{
  const f=fixture(),other=f.tab()
  const {id}=await f.save(original)
  const stale=await other.read()
  await f.save({...follow,id})
  const result=await other.write(stale,{type:'delete',id,list:'judgments',confirmed:true})
  assert.equal(result.ok,false)
  assert.equal(result.snapshot.judgments[0].reviews.length,1)
})

test('subscriptions transmit only a change signal, re-read the store and stop after unsubscribe',async()=>{
  const f=fixture(),seen=[]
  let closed=false
  const channel={close:()=>{closed=true}}
  const other=f.tab({channel:()=>channel})
  const unsubscribe=other.subscribe(snapshot=>seen.push(snapshot))
  await f.save(note)
  assert.deepEqual(f.sent,['changed'])
  await channel.onmessage({data:{text:'untrusted notification'}})
  assert.equal(seen.length,0)
  await channel.onmessage({data:'changed'})
  f.values.clear()
  await channel.onmessage({data:'changed'})
  unsubscribe()
  assert.equal(closed,true)
  await channel.onmessage({data:'changed'})
  assert.deepEqual(seen.map(snapshot=>snapshot.notes.length),[1,0])
})

test('when notifications are unavailable a subsequent explicit read still reflects committed changes',async()=>{
  const f=fixture()
  const isolated=f.tab({channel:()=>{throw Error()}})
  const unsubscribe=isolated.subscribe(()=>assert.fail())
  const saved=await isolated.write(await isolated.read(),watch)
  assert.equal(saved.ok,true)
  assert.deepEqual(await f.store.read(),saved.snapshot)
  unsubscribe()
})
