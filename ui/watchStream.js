import {recordHistory} from './watchHistoryControl.js'
import {mergeQuote,streamStatus} from './watchlist.js'

// One browser connection per active view. No supplier credentials or external URLs.
export function createQuoteHook(React) {
  return function useQuotes(client,symbols,refresh,priority=symbols){
    const key=symbols.join(','),watch=priority.slice(0,30).sort().join(',')
    const newest=React.useRef(watch),syncRef=React.useRef(null)
    React.useLayoutEffect(()=>{newest.current=watch;syncRef.current?.()},[watch])
    const [rows,setRows]=React.useState({})
    const [bars,setBars]=React.useState({}),[historySignals,setHistorySignals]=React.useState({})
    const histories=React.useRef({}),oneRef=React.useRef(null)
    const syncDetail=React.useCallback(id=>oneRef.current?.(id),[])
    const [state,setState]=React.useState({label:'无活动订阅',active:[]})
    React.useEffect(()=>{
      let done=false,ws=null,timer,monitor,attempt=0,epoch=null,seq=null,seen=0
      const ctrl=new AbortController(),ids=key?key.split(','):[],allowed=new Set(ids)
      const commit=items=>{if(!done && Array.isArray(items))setRows(old=>{
        let out=old
        for(const item of items||[]) if(allowed.has(item?.symbol)){
          const q=mergeQuote(out[item.symbol],item)
          if(q && q!==out[item.symbol]){if(out===old)out={...old};out[item.symbol]=q}
        }
        return out
      })}
      const label=(v,active=[])=>{if(!done)setState({label:v,active,upstream:null})}
      let snapshotting=false,queued=false
      async function snapshots(){
        if(snapshotting){queued=true;return}
        snapshotting=true
        try {for(let i=0;i<ids.length&&!done;i+=25){
          const batch=ids.slice(i,i+25),{items}=await client.quotes(batch,ctrl.signal);commit(items)
        }}catch(e){if(!done && [401,403].includes(e.status)){setRows({});label('无访问权限')}}
        finally {snapshotting=false;if(queued&&!done){queued=false;snapshots()}}
      }
      oneRef.current=id=>{
        if(done||ids.length!==1||ids[0]!==id||document.hidden||!navigator.onLine)return false
        snapshots();return true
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
          if(attempt)snapshots()
        }
        sock.onmessage=e=>{
          if(done||sock!==ws) return
          let m;try{m=JSON.parse(e.data)}catch{return}
          if(!m || typeof m!=='object') return
          seen=Date.now();attempt=0
          if(m.epoch!=null && epoch!=null && m.epoch!==epoch){seq=null;snapshots()}
          if(m.epoch!=null)epoch=m.epoch
          if(Number.isSafeInteger(m.seq)){if(seq!=null&&m.seq<=seq)return;if(seq!=null&&m.seq>seq+1)snapshots();seq=m.seq}
          if(m.type==='trade'||m.type==='quote'){commit([m]);if(m.invalidateQuote===true)snapshots()}
          if(m.type==='snapshot'){commit(m.items || []);if(Array.isArray(m.items)&&m.items.some(v=>v?.invalidateQuote===true))snapshots()}
          if(m.type==='status'||m.type==='ack')setState(old=>streamStatus(old,m,allowed))
          if(m.type==='history-invalidate'){
            const old=histories.current,next=recordHistory(old,m,allowed)
            if(next!==old){histories.current=next;setHistorySignals(next);setBars(x=>({...x,[m.symbol]:(x[m.symbol]||[]).filter(b=>b.tradingDate!==m.affectedTradingDate)}))}return
          }
          if(m.type==='bar'&&allowed.has(m.symbol)&&m.session==='regular'&&Number.isFinite(Date.parse(m.bar?.time))){
            setBars(old=>{
              const prev=(old[m.symbol]||[]).filter(v=>v.tradingDate===m.tradingDate && v.bar.time!==m.bar.time)
              return {...old,[m.symbol]:[...prev,m].slice(-400)}
            })
          }
          if(m.type==='error')label('订阅暂不可用')
        }
        sock.onclose=({code})=>{
          if(done||sock!==ws)return
          ws=null
          if([1008,4401,4403].includes(code)){setRows({});label('无访问权限');return}
          label('推送断开');schedule()
        }
        sock.onerror=()=>{if(!done&&ws===sock)label('推送连接异常')}
      }
      function schedule(){clearTimeout(timer);if(!done&&!document.hidden&&navigator.onLine)timer=setTimeout(connect,Math.min(60000,1000*2**Math.min(6,attempt++))*(.8+Math.random()*.4))}
      function reset(){
        clearTimeout(timer)
        const old=ws;ws=null;if(old){old.onclose=null;old.close()}
        if(document.hidden||!navigator.onLine)label('连接已暂停')
        else if(ids.length){snapshots();connect()}
      }
      setBars(old=>Object.fromEntries(Object.entries(old).filter(([k])=>allowed.has(k))))
      setRows(old=>Object.fromEntries(Object.entries(old).filter(([k])=>allowed.has(k))))
      if(ids.length){reset();monitor=setInterval(()=>{if(ws?.readyState===1 && Date.now()-seen>60000)reset()},15000)}else label('无活动订阅')
      window.addEventListener('offline',reset);window.addEventListener('online',reset);document.addEventListener('visibilitychange',reset)
      return ()=>{done=true;syncRef.current=null;oneRef.current=null;ctrl.abort();clearTimeout(timer);clearInterval(monitor)
        window.removeEventListener('offline',reset);window.removeEventListener('online',reset);document.removeEventListener('visibilitychange',reset)
        if(ws){ws.onclose=null;ws.close()}}
    },[client,key,refresh])
    return {rows,bars,historySignals,syncDetail,...state}
  }
}
