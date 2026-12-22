import {onPublicSite} from './boardModel.js'
import {listedUS} from './publicIexModel.js'
import {readFullManifest,readFullQuarter,fullSeries} from './fullHistoryModel.js'

const root='https://raw.githubusercontent.com/DISKETR/tidal-macro/public-session-archive-v1/'
const check=value=>{if(!value)throw Error('Invalid full-session history')}
export const supportsFullHistory=mode=>['5Min','15Min','1Hour','4Hour','1Day'].includes(mode)

async function request(name,signal,hash){
  const limit=hash?2097152:262144
  const response=await fetch(root+name+'.json',{signal,credentials:'omit',cache:'no-store',
    redirect:'error',referrerPolicy:'no-referrer'})
  check(response.ok&&!(Number(response.headers.get('content-length'))>limit))
  // Limit decoded bytes even when Content-Length describes compressed data.
  const reader=response.body.getReader(),parts=[]
  let length=0
  try{
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      length+=value.byteLength
      check(length<=limit)
      parts.push(value)
    }
  }finally{reader.cancel().catch(()=>{})}
  const bytes=new Uint8Array(length)
  let offset=0
  for(const part of parts){bytes.set(part,offset);offset+=part.length}
  if(hash){
    const digest=await crypto.subtle.digest('SHA-256',bytes)
    check(Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('')===hash)
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
}

export async function loadFullHistory(symbol,mode,quarter,signal,previous){
  check(onPublicSite()&&listedUS(symbol)&&supportsFullHistory(mode))
  // Reproject the open quarter locally. A newly requested quarter must
  // match the current manifest, including its hash of the exact file bytes.
  const reuse=previous?.manifest.symbol===symbol&&(mode==='1Day'||previous.file?.quarter===quarter)
  const manifest=reuse?previous.manifest:readFullManifest(symbol,await request(symbol,signal))
  const options=manifest.quarters.map(([id])=>id)
  const id=quarter??options[0]
  let file=null
  if(mode!=='1Day'){
    check(options.includes(id))
    const hash=manifest.quarters[options.indexOf(id)][1]
    check(/^[a-f0-9]{64}$/.test(hash)&&!signal.aborted)
    file=reuse?previous.file:readFullQuarter(manifest,id,await request(symbol+'.'+id,signal,hash))
  }
  check(!signal.aborted)
  const data=fullSeries(manifest,file,mode)
  check(data.rows.length)
  return {manifest,file,mode,options,data,quarter:id}
}

// Leave the displayed window intact until its replacement has passed all
// checks. A cancelled selection cannot move the viewport or change periods.
export function useFullHistory(React,symbol,enabled,apply,resume=null){
  const [loaded,set]=React.useState(resume),[status,update]=React.useState(null)
  const task=React.useRef(null)
  const current=enabled&&loaded?.manifest.symbol===symbol?loaded:null
  function cancel(){
    const active=task.current
    if(!active)return
    task.current=null
    clearTimeout(active.timer)
    active.controller.abort()
  }
  // A new viewport gesture supersedes both pending and failed transfers.
  function intent(){cancel();update(null)}
  function reset(){cancel();set(null);update(null)}
  React.useLayoutEffect(()=>{
    if(!current)reset()
    const hide=()=>{if(document.hidden)intent()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{cancel();document.removeEventListener('visibilitychange',hide)}
  },[symbol,enabled])
  async function load(mode,quarter=current?.quarter,pan=0){
    if(!enabled||document.hidden)return
    cancel()
    const active={controller:new AbortController()}
    task.current=active
    const failed=()=>{if(task.current===active){cancel();update({error:true,mode,quarter,pan})}}
    active.timer=setTimeout(failed,30000)
    update({loading:true,mode,quarter})
    try{
      const view=await loadFullHistory(symbol,mode,quarter,active.controller.signal,current)
      if(task.current!==active)return
      clearTimeout(active.timer)
      task.current=null
      set(view);update(null);apply(mode,pan)
    }catch{failed()}
  }
  return {current,status,load,intent,reset}
}
