import {BRIDGE_PATH,readyForParent,WATCHDOG_MS,childPhase,childInteraction,displayPath,directoryPath,directoryPhase,directoryShowablePhase,directoryIntent,directoryMasked,directoryOpenNotice,notice,interactionNotice,readCommand,showablePhase} from './publicDisplayWire.js'

export function startPagesDisplayBridge(config){
  const here=location, root=document.getElementById('display-frames')
  if(!root||!config?.origin||!config.pagesOrigin||config.origin===config.pagesOrigin||parent===window)return
  const embedded=config.protocol==='parent-v2'
  if(embedded){
    // about:srcdoc inherits the trusted Pages origin. Never inspect a cross-site location.
    try{
      if(here.href!=='about:srcdoc'||window.origin!==config.pagesOrigin||parent.location.origin!==config.pagesOrigin||
        !['/tidal-macro/','/tidal-macro/index.html'].includes(parent.location.pathname))return
    }catch{return}
  }else if(here.origin!==config.pagesOrigin||here.pathname!==BRIDGE_PATH||here.search||here.hash)return
  let newest=0,current=null,staged=null
  const admissible=(record,phase)=>record?.directory?directoryShowablePhase(phase):showablePhase(phase)
  const send=(op,ticket,phase)=>parent.postMessage(notice(op,ticket,phase),config.pagesOrigin)
  const cancel=()=>{
    if(!staged)return
    clearTimeout(staged.timer)
    staged.frame.remove()
    staged=null
  }
  function makeFrame(tuple){
    const directory=tuple.op==='prepare-directory'
    const path=directory?directoryPath(config):displayPath(config,tuple.symbol,tuple.period,tuple.window)
    if(!path)return
    const frame=document.createElement('iframe')
    frame.title=directory?'固定股市目录报价与筛选':tuple.symbol+' 价格、K线及成交量'
    frame.setAttribute('sandbox','allow-scripts allow-same-origin')
    frame.setAttribute('referrerpolicy','no-referrer')
    frame.setAttribute('credentialless','')
    frame.className='staged'
    frame.tabIndex=-1
    frame.setAttribute('aria-hidden','true')
    frame.src=config.origin+path
    const record={frame,tuple,ticket:tuple.ticket,phase:null,timer:null,interactive:false,directory}
    staged=record
    root.append(frame)
    record.timer=setTimeout(()=>{
      if(staged!==record||record.phase)return
      send('rendered',record.ticket,'no-signal')
      cancel()
    },WATCHDOG_MS)
  }
  window.addEventListener('message',event=>{
    if(event.origin===config.pagesOrigin&&event.source===parent){
      const msg=readCommand(event.data,config)
      if(!msg)return
      if(msg.op==='prepare'||msg.op==='prepare-directory'){
        if(msg.ticket<=newest)return
        newest=msg.ticket;cancel();makeFrame(msg)
      } else if(msg.op==='mask-directory'&&current?.directory&&current.ticket===msg.ticket){
        current.maskPending=true
        current.frame.contentWindow.postMessage({kind:'tidal-public-stock-directory-mask',version:1},config.origin)
      } else if(msg.op==='focus-directory'&&current?.directory&&current.ticket===msg.ticket){
        current.frame.contentWindow.postMessage(
          {kind:'tidal-public-stock-directory-focus',version:1,symbol:msg.symbol},config.origin)
      } else if(msg.op==='cancel'&&msg.ticket===staged?.ticket)cancel()
      else if(msg.op==='clear'){
        if(msg.ticket!==newest)return
        cancel();current?.frame.remove();current=null
      }
      return
    }
    if(embedded&&staged&&!staged.opened&&readyForParent(event,config.origin,staged.frame.contentWindow)){
      staged.opened=true
      staged.frame.contentWindow.postMessage({kind:'tidal-display-open',version:2},config.origin)
      return
    }
    if(current?.directory){
      if(current.maskPending&&directoryMasked(event,config.origin,current.frame.contentWindow)){
        current.maskPending=false
        send('directory-masked',current.ticket)
        return
      }
      const symbol=directoryIntent(event,config.origin,current.frame.contentWindow)
      if(symbol){
        parent.postMessage(directoryOpenNotice(current.ticket,symbol),config.pagesOrigin)
        return
      }
    }
    if(current?.interactive){
      const state=childInteraction(event,config.origin,current.frame.contentWindow,current.tuple,config)
      if(state){
        if(state!==current.interaction){
          current.interaction=state
          parent.postMessage(interactionNotice(current.ticket,state),config.pagesOrigin)
        }
        return
      }
    }
    const record=staged
    if(!record||record.phase||embedded&&!record.opened)return
    // The staged child may advertise capability but cannot grant promotion
    // or change the committed display's gesture/hold state.
    if(!record.directory&&childInteraction(event,config.origin,record.frame.contentWindow,record.tuple,config)==='current'){
      record.interactive=true
      return
    }
    const verified=record.directory?directoryPhase(event,config.origin,record.frame.contentWindow):
      childPhase(event,config.origin,record.frame.contentWindow,record.tuple,config)
    if(!verified)return
    record.phase=verified
    clearTimeout(record.timer)
    send('rendered',record.ticket,verified)
    if(!admissible(record,verified))cancel()
    // Parent eligibility may change after the child's message. A ready frame
    // is promoted only after a separate, matching parent commit.
    else record.timer=setTimeout(()=>{if(staged===record)cancel()},WATCHDOG_MS)
  })
  // The trusted same-origin parent calls this synchronously only after its
  // own final gesture/visibility check, avoiding an async commit race. The
  // cross-origin display never sees this API or any data from the parent.
  Object.defineProperty(window,'commitTidalDisplayV1',{value(ticket){
    if(staged?.ticket!==ticket||!admissible(staged,staged.phase))return false
    const next=staged
    clearTimeout(next.timer);staged=null
    current?.frame.remove();current=next
    next.interaction='current'
    next.frame.className='current'
    next.frame.tabIndex=0
    next.frame.removeAttribute('aria-hidden')
    return true
  }})
  // Only the trusted Pages parent can invoke this same-origin transaction
  // guard. Never provide navigation control or read child DOM values.
  Object.defineProperty(window,'currentTidalInteractionV1',{value(ticket){
    if(current?.ticket!==ticket||!current.interactive)return null
    return document.activeElement===current.frame?'holding':current.interaction
  }})
  window.addEventListener('pagehide',cancel)
  send('hello',0)
}
