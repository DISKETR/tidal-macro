import {recordHistory} from './watchHistoryControl.js'
import {streamStatus} from './watchlist.js'
import {mergeLiveQuote,streamMinute} from './watchLivePeriod.js'

// A denied private request invalidates this entire view, including requests
// already in flight and sibling panels. A retry gets a new, empty session.
export function privateSession(client,onDenied){
  const session=new AbortController(),signal=session.signal
  function revoke(){
    if(signal.aborted)return
    session.abort()
    onDenied()
  }
  const scoped={signal,revoke,stream(){signal.throwIfAborted();return client.stream()}}
  for(const method of ['list','quotes','detail','search','put']){
    scoped[method]=async(...args)=>{
      // All private REST methods accept the caller's abort signal last.
      const caller=args.pop()
      const request=AbortSignal.any([signal,caller])
      request.throwIfAborted()
      try{
        const value=await client[method](...args,request)
        request.throwIfAborted()
        return value
      }catch(e){
        if(!request.aborted&&[401,403].includes(e?.status))revoke()
        throw e
      }
    }
  }
  return scoped
}

// One browser connection per active view. No supplier credentials or external URLs.
export function createQuoteHook(React) {
  return function useQuotes(client,symbols,refresh,priority=symbols){
    const key=symbols.join(','),watch=priority.slice(0,30).sort().join(',')
    const newest=React.useRef(watch),syncRef=React.useRef(null)
    React.useLayoutEffect(()=>{newest.current=watch;syncRef.current?.()},[watch])
    const [{rows,quoteFailures},setBook]=React.useState({rows:{},quoteFailures:{},accepted:{}})
    const revision=React.useRef(0)
    const [bars,setBars]=React.useState({}),[historySignals,setHistorySignals]=React.useState({})
    const [recovery,setRecovery]=React.useState(0)
    const histories=React.useRef({}),oneRef=React.useRef(null)
    const syncDetail=React.useCallback(id=>oneRef.current?.(id),[])
    const [state,setState]=React.useState({label:'无活动订阅',active:[]})
    React.useEffect(()=>{
      let done=false,ws=null,timer,monitor,attempt=0,epoch=null,seq=null,seen=0,opened=false,upstreamInterrupted=false
      const ctrl=new AbortController(),ids=key?key.split(','):[],allowed=new Set(ids)
      function commit(items,batch=null,started=0){
        if(done)return
        const version=++revision.current
        setBook(old=>{
          const rows={...old.rows},quoteFailures={...old.quoteFailures},accepted={...old.accepted}
          for(const item of Array.isArray(items)?items:[]){
            const id=item?.symbol
            if(!allowed.has(id)||batch&&!batch.includes(id))continue
            if(batch&&accepted[id]>started&&!item.invalidateQuote&&(item.error||item.unavailable||item.isStale))continue
            const q=mergeLiveQuote(rows[id],item)
            if(!q||q===rows[id])continue
            rows[id]=q
            // The hub reuses its most recent quote for five seconds. A cache
            // hit is a successful refresh when the hub confirms it is fresh.
            if(q.source==='alpaca'&&q.feed==='iex'&&q.currency==='USD'&&Number.isFinite(q.price)&&q.price>0&&
              q.eventTime===item.eventTime&&q.price===item.price&&!q.error&&!q.unavailable&&!q.invalidateQuote&&
              !item.unavailable&&!q.isStale&&(!q.isCached||item.isStale===false)){
              accepted[id]=version
              delete quoteFailures[id]
            }
          }
          // An empty or failed repair cannot obscure a valid trade received
          // while that request was outstanding. WS health is independent.
          for(const id of batch||[])if(!(accepted[id]>started))quoteFailures[id]=true
          return {rows,quoteFailures,accepted}
        })
      }
      const label=(v,active=[])=>{if(!done)setState({label:v,active,upstream:null})}
      let snapshotting=false,queued=false
      async function snapshots(){
        if(snapshotting){queued=true;return}
        snapshotting=true
        try {for(let i=0;i<ids.length&&!done;i+=25){
          const batch=ids.slice(i,i+25),started=revision.current
          try{
            const result=await client.quotes(batch,ctrl.signal)
            commit(result?.items,batch,started)
          }catch(e){
            if([401,403].includes(e?.status))deny()
            else commit([],batch,started)
          }
        }}
        finally {snapshotting=false;if(queued&&!done){queued=false;snapshots()}}
      }
      oneRef.current=id=>{
        if(done||ids.length!==1||ids[0]!==id||document.hidden||!navigator.onLine)return false
        snapshots();return true
      }
      // Keep a stable history key during recovery. Only a private detail
      // view with a current calendar can use this token to backfill its bars.
      function recover(){
        setRecovery(n=>n+1)
        snapshots()
      }
      function connect(){
        clearTimeout(timer)
        if(done || document.hidden || !ids.length || !navigator.onLine) return
        const sock=ws=client.stream();label(attempt?'重连中':'正在连接')
        epoch=null;seq=null;seen=Date.now()
        sock.onopen=()=>{if(done||sock!==ws)return;seen=Date.now()
          let desired=new Set(),rid=0
          function update(){
            if(done||ws!==sock||sock.readyState!==1)return
            const next=new Set(newest.current.split(',').filter(s=>allowed.has(s)))
            const removed=[...desired].filter(v=>!next.has(v)),added=[...next].filter(v=>!desired.has(v))
            if(removed.length)sock.send(JSON.stringify({type:'unsubscribe',requestId:'view-'+(++rid),symbols:removed}))
            if(added.length)sock.send(JSON.stringify({type:'subscribe',requestId:'view-'+(++rid),symbols:added}))
            desired=next
          }
          syncRef.current=update;update()
          if(opened){upstreamInterrupted=false;recover()}
          else opened=true
        }
        sock.onmessage=e=>{
          if(done||sock!==ws) return
          let m;try{m=JSON.parse(e.data)}catch{return}
          if(!m || typeof m!=='object') return
          seen=Date.now();attempt=0
          if(m.type==='reset'){reset();return}
          const changed=m.epoch!=null&&epoch!=null&&m.epoch!==epoch
          if(changed)seq=null
          if(m.epoch!=null)epoch=m.epoch
          let gap=false
          if(Number.isSafeInteger(m.seq)){
            if(seq!=null&&m.seq<=seq)return
            gap=seq!=null&&m.seq>seq+1
            seq=m.seq
          }
          if(gap||changed){
            recover()
            // Reassert the current selection on the same transport, without
            // losing the event which followed a missing sequence.
            const symbols=newest.current.split(',').filter(s=>allowed.has(s))
            if(symbols.length&&sock.readyState===1)
              sock.send(JSON.stringify({type:'subscribe',requestId:'recover-'+seq,symbols}))
          }
          if(m.type==='status'){
            if(m.stream==='offline')upstreamInterrupted=true
            if(m.stream==='live'&&upstreamInterrupted){upstreamInterrupted=false;if(!gap&&!changed)recover()}
          }
          if(m.type==='trade'||m.type==='quote'){commit([m]);if(m.invalidateQuote===true)snapshots()}
          if(m.type==='snapshot'){commit(m.items || []);if(Array.isArray(m.items)&&m.items.some(v=>v?.invalidateQuote===true))snapshots()}
          if(m.type==='status'||m.type==='ack')setState(old=>streamStatus(old,m,allowed))
          if(m.type==='history-invalidate'){
            const old=histories.current,next=recordHistory(old,m,allowed)
            if(next!==old){histories.current=next;setHistorySignals(next);setBars(x=>({...x,[m.symbol]:(x[m.symbol]||[]).filter(b=>b.tradingDate!==m.affectedTradingDate)}))}return
          }
          if(m.type==='bar'&&allowed.has(m.symbol)){
            const time=streamMinute(m,m.symbol)
            if(time===null)return
            setBars(old=>{
              const prior=old[m.symbol]||[]
              if(prior.length&&prior[0].tradingDate>m.tradingDate)return old
              const prev=prior.filter(v=>v.tradingDate===m.tradingDate&&Date.parse(v.bar.time)!==time)
              return {...old,[m.symbol]:[...prev,m].slice(-400)}
            })
          }
          if(m.type==='error')label('订阅暂不可用')
        }
        sock.onclose=({code})=>{
          if(done||sock!==ws)return
          ws=null
          if([1008,4401,4403].includes(code)){deny();return}
          label('推送断开');schedule()
        }
        sock.onerror=()=>{if(!done&&ws===sock)label('推送连接异常')}
      }
      function schedule(){clearTimeout(timer);if(!done&&!document.hidden&&navigator.onLine)timer=setTimeout(connect,Math.min(60000,1000*2**Math.min(6,attempt++))*(.8+Math.random()*.4))}
      function reset(){
        if(done)return
        clearTimeout(timer)
        const old=ws;ws=null;if(old){old.onclose=null;old.close()}
        if(document.hidden||!navigator.onLine)label('连接已暂停')
        else if(ids.length){if(!opened)snapshots();connect()}
      }
      function stop(){
        if(done)return
        done=true;syncRef.current=null;oneRef.current=null;ctrl.abort()
        clearTimeout(timer);clearInterval(monitor)
        client.signal?.removeEventListener('abort',deny)
        window.removeEventListener('offline',reset);window.removeEventListener('online',reset);document.removeEventListener('visibilitychange',reset)
        if(ws){ws.onclose=null;ws.close();ws=null}
      }
      function deny(){
        if(done)return
        stop()
        histories.current={}
        setBook({rows:{},quoteFailures:{},accepted:{}});setBars({});setHistorySignals({});setRecovery(0)
        setState({label:'无访问权限',active:[],upstream:null})
        client.revoke?.()
      }
      if(client.signal?.aborted){deny();return}
      client.signal?.addEventListener('abort',deny)
      setBars(old=>Object.fromEntries(Object.entries(old).filter(([k])=>allowed.has(k))))
      const filter=items=>Object.fromEntries(Object.entries(items).filter(([k])=>allowed.has(k)))
      setBook(old=>({rows:filter(old.rows),quoteFailures:filter(old.quoteFailures),accepted:filter(old.accepted)}))
      if(ids.length){reset();monitor=setInterval(()=>{if(ws?.readyState===1 && Date.now()-seen>60000)reset()},15000)}else label('无活动订阅')
      window.addEventListener('offline',reset);window.addEventListener('online',reset);document.addEventListener('visibilitychange',reset)
      return stop
    },[client,key,refresh])
    return {rows,bars,historySignals,syncDetail,recovery,quoteFailures,...state}
  }
}
