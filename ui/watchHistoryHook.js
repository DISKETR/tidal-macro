import {historyDays,guardedHistory} from './watchHistoryControl.js'
export function createHistoryHook(React){
 return function useHistory({key,id,range,client,signals}){
  const [known,setKnown]=React.useState(null),[reply,setReply]=React.useState(null),[retry,setRetry]=React.useState(0)
  const identity=id+'|'+range,prior=known?.identity===identity?known.data:null
  const stamp=historyDays(prior,signals).map(e=>e.join(':')).join('|')
  const scope=key?key+'|'+identity+'|'+stamp:'',ticket=scope+'|'+retry
  React.useEffect(()=>{
   if(!scope)return
   const c=new AbortController()
   Promise.resolve().then(()=>client.detail(id,'bars',range,c.signal)).then(data=>{
    if(!c.signal.aborted){setKnown({identity,data});setReply({ticket,data})}
   },e=>{if(!c.signal.aborted){const forbidden=[401,403].includes(e?.status);if(forbidden)setKnown(null);setReply({ticket,forbidden,error:forbidden?'没有历史访问权限':'未能取得历史走势'})}})
   return ()=>c.abort()
  },[ticket])
  const current=reply?.ticket===ticket?reply:null
  // During the request, leave unrelated dates visible but immediately withdraw
  // the signalled part of the graph. Never carry a series across stocks/ranges.
  const data=guardedHistory(current?.forbidden?null:(current?.data||(stamp?prior:null)),signals)
  React.useEffect(()=>{
   if(!scope||!data?.historyIntegrityPending||data.refreshError==='history_original_minute_unverified'||retry>=4||globalThis.document?.hidden)return
   const tm=setTimeout(()=>setRetry(n=>n+1),[15000,30000,60000,120000][retry]);return ()=>clearTimeout(tm)
  },[scope,!!data?.historyIntegrityPending,data?.refreshError,retry])
  React.useEffect(()=>setRetry(0),[scope])
  return {data,error:current?.error&&!data?current.error:null}
 }
}
