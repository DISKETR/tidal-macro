import {stockDirectoryAnchor} from './stockDirectory.js'
import {visitIdentity} from './visit.js'
import {bridgeProps,WATCHDOG_MS,OLD_AFTER_MS,directoryPath,command,directoryFocus,directoryShowablePhase,readNotice} from './publicDisplayWire.js'

const config=__TIDAL_PUBLIC_DISPLAY__
export const keepPublicStockDirectory=page=>(page==='stocks'||page==='market-stock')&&
  !!directoryPath(config)&&config.origin!==config.pagesOrigin&&config.pagesOrigin===globalThis.location?.origin
const statusText={
  empty:'这次没有可核实的目录报价。',
  stale:'服务未确认较新的目录报价。',
  unavailable:'目录报价未通过核验或服务暂不可用。',
  unauthorized:'服务确认目录报价权限不可用；原报价已隐藏。',
  'no-signal':'没能确认目录报价。浏览器隐私限制或网络问题都可能阻止加载。',
  offline:'网络已断开，未核验新的目录报价。',
  hidden:'已离开目录或页面不可见，停止这次更新。',
  held:'你正在使用原表，已停换表并隐藏旧成交。移出原表后可手动刷新。',
  'mask-failed':'未确认旧成交已经移除，已关闭原报价表。',
}
const untouched={mode:'closed',phase:null,shownPhase:null,shown:false,age:false,masking:false}

export function createPublicStockDirectoryQuotes(React){
  return function PublicStockDirectoryQuotes({active,go,setAdmitted}){
    const [view,publish]=React.useState(untouched),[serial,setSerial]=React.useState(0)
    const wrapper=React.useRef(null),loadButton=React.useRef(null),refreshButton=React.useRef(null)
    const state=React.useRef({view,active,opened:false,originVisit:null,ticket:0,shownTicket:0,connected:false,
      pending:0,watch:null,age:null,mask:null,departure:null,returning:null,focusOnLoad:false,focusOnClose:false})
    const l=state.current;l.active=active;l.go=go
    const entry=visitIdentity()
    function update(fields){
      l.view={...l.view,...fields}
      publish(l.view)
    }
    const post=(op,ticket)=>wrapper.current?.contentWindow?.postMessage(command(op,ticket),config.pagesOrigin)
    function stop(){
      clearTimeout(l.watch);l.watch=null
      if(l.pending&&l.connected)post('cancel',l.pending)
      l.pending=0
    }
    function stopMask(){
      clearTimeout(l.mask);l.mask=null
    }
    function retire(phase){
      l.returning?.stop(true);stop();stopMask();clearTimeout(l.age);l.age=null
      wrapper.current?.setAttribute('data-directory-masking','true')
      post('clear',l.ticket)
      l.shownTicket=0
      update({phase,shownPhase:null,shown:false,age:false,masking:false});setAdmitted(false)
    }
    function maskOld(){
      const ticket=l.shownTicket
      wrapper.current?.setAttribute('data-directory-masking','true')
      update({phase:'held',age:true,masking:true})
      post('mask-directory',ticket)
      stopMask()
      l.mask=setTimeout(()=>{
        if(l.shownTicket===ticket&&l.view.masking)retire('mask-failed')
      },1500)
    }
    function clear({refocus=false}={}){
      l.returning?.stop(true);stop();stopMask();clearTimeout(l.age);l.age=null
      l.opened=false;l.connected=false;l.originVisit=null;l.shownTicket=0;l.departure=null;l.focusOnLoad=false
      l.focusOnClose=refocus
      update({...untouched});setAdmitted(false)
    }
    function begin(){
      if(!active||!keepPublicStockDirectory('stocks')||!entry||document.visibilityState!=='visible')return
      if(navigator.onLine===false){update({phase:'offline'});return}
      if(l.pending||l.view.masking)return
      if(!l.opened){
        l.opened=true;l.originVisit=entry;l.focusOnLoad=true
      }else if(!l.connected&&!l.shownTicket)setSerial(n=>n+1)
      const id=++l.ticket
      l.pending=id
      update({mode:'opened',phase:'loading'})
      if(l.connected)post('prepare-directory',id)
      l.watch=setTimeout(()=>{
        if(l.pending!==id)return
        stop();update({phase:'no-signal',age:l.view.shown})
      },WATCHDOG_MS+1000)
    }
    // Native Back can land again on the list before React commits the
    // intermediate detail. Arm from real history as well as layout, but only
    // for this recorded visit, same visible frame and currently admitted ticket.
    function armReturn(){
      const source=l.departure,frame=wrapper.current
      const onOriginVisit=()=>visitIdentity()===source.entry&&location.hash.split('?')[0]==='#stocks'
      if(!source||!frame||!l.opened||!onOriginVisit()||document.visibilityState!=='visible')return
      if(l.returning?.source===source&&l.returning.frame===frame)return
      l.returning?.stop(false)
      const before=performance.now(),limit=260,job={source,frame,stop:stopListening}
      let next=null,timeout=null,finished=false
      function stopListening(consume){
        if(finished)return
        finished=true
        if(next!==null)cancelAnimationFrame(next)
        clearTimeout(timeout)
        if(l.returning===job)l.returning=null
        if(consume&&l.departure===source)l.departure=null
        document.removeEventListener('pointerdown',interrupt,true)
        document.removeEventListener('keydown',interrupt,true)
        document.removeEventListener('wheel',interrupt,true)
        document.removeEventListener('focusin',focusArrived,true)
        document.removeEventListener('visibilitychange',visible)
      }
      function interrupt(e){if(e.isTrusted)stopListening(true)}
      function visible(){if(document.visibilityState!=='visible')stopListening(true)}
      function focusArrived(e){
        if(e.target===frame){
          if(next!==null)cancelAnimationFrame(next)
          next=requestAnimationFrame(restore)
        }else if(e.isTrusted&&l.active&&e.target?.matches?.('button,a[href],input,select,textarea,[contenteditable]')){
          stopListening(true)
        }
      }
      function restore(){
        next=null
        const spot=history.state?.tidalSpot?.key,now=performance.now()
        if(finished||l.returning!==job||l.departure!==source||wrapper.current!==frame||!onOriginVisit()||
           (spot&&spot!==source.key)||document.visibilityState!=='visible'||!l.view.shown||l.view.masking||
           !source.ticket||l.shownTicket!==source.ticket||now<before||now-before>=limit){stopListening(true);return}
        // React may still be displaying detail when native history fires.
        // Wait for its active, rendered directory and actual browser focus;
        // the relay itself never focuses a parent or touches layout/scroll.
        if(l.active&&spot===source.key&&frame.dataset.return===source.key&&document.activeElement===frame&&
           frame.getClientRects().length&&getComputedStyle(frame).visibility==='visible'){
          frame.contentWindow?.postMessage(directoryFocus(source.ticket,source.symbol),config.pagesOrigin)
          stopListening(true)
        }else next=requestAnimationFrame(restore)
      }
      document.addEventListener('pointerdown',interrupt,true)
      document.addEventListener('keydown',interrupt,true)
      document.addEventListener('wheel',interrupt,true)
      document.addEventListener('focusin',focusArrived,true)
      document.addEventListener('visibilitychange',visible)
      l.returning=job
      timeout=setTimeout(()=>stopListening(true),limit)
      next=requestAnimationFrame(restore)
    }
    React.useEffect(()=>{
      function accept(event){
        const m=readNotice(event,config.pagesOrigin,wrapper.current?.contentWindow)
        if(!m||!l.opened)return
        if(m.op==='directory-masked'){
          if(m.ticket===l.shownTicket&&l.view.masking){
            stopMask();wrapper.current?.removeAttribute('data-directory-masking');update({masking:false})
          }
          return
        }
        if(!l.active||visitIdentity()!==l.originVisit||document.visibilityState!=='visible')return
        if(m.op==='hello'){
          l.connected=true
          if(l.pending&&navigator.onLine!==false)post('prepare-directory',l.pending)
          return
        }
        if(m.op==='directory-open'){
          if(!l.view.shown||l.view.masking||m.ticket!==l.shownTicket||!wrapper.current||l.departure)return
          const key=stockDirectoryAnchor(m.symbol)
          if(!key)return
          // Use the existing native visit anchor without reading cross-origin
          // price, date, filter, row geometry, or any other child data.
          wrapper.current.setAttribute('data-return',key)
          l.departure={entry:l.originVisit,symbol:m.symbol,key,ticket:l.shownTicket}
          l.go('market-stock',m.symbol,undefined,key)
          if(location.hash.split('?')[0]==='#stocks')l.departure=null
          return
        }
        if(m.op!=='rendered'||!l.pending||m.ticket!==l.pending)return
        if(navigator.onLine===false){stop();update({phase:'offline',age:l.view.shown});return}
        if(m.phase==='unauthorized'){retire(m.phase);return}
        if(!directoryShowablePhase(m.phase)){
          stop();update({phase:m.phase,age:l.view.shown});return
        }
        if(m.phase!=='empty'&&l.view.shown&&document.activeElement===wrapper.current){
          stop();maskOld();return
        }
        const commit=wrapper.current?.contentWindow?.commitTidalDisplayV1
        if(typeof commit!=='function'||commit(m.ticket)!==true){
          stop();update({phase:'no-signal',age:l.view.shown});return
        }
        clearTimeout(l.watch);l.watch=null;l.pending=0
        l.shownTicket=m.ticket
        wrapper.current?.removeAttribute('data-directory-masking')
        update({phase:m.phase,shownPhase:m.phase,shown:true,age:false,masking:false});setAdmitted(true)
        clearTimeout(l.age)
        l.age=setTimeout(()=>{if(l.view.shown)update({age:true})},OLD_AFTER_MS)
      }
      function offline(){
        if(!l.opened||!l.active)return
        stop();update({phase:'offline',age:l.view.shown})
      }
      function disappear(){
        if(document.visibilityState!=='visible'&&l.pending){
          stop();update({phase:'hidden',age:l.view.shown})
        }
      }
      function nativeHistory(e){
        if(!e.isTrusted)return
        const pending=l.returning
        if(pending&&(visitIdentity()!==pending.source.entry||location.hash.split('?')[0]!=='#stocks')){pending.stop(true);return}
        armReturn()
      }
      window.addEventListener('popstate',nativeHistory)
      window.addEventListener('message',accept)
      window.addEventListener('offline',offline)
      document.addEventListener('visibilitychange',disappear)
      return ()=>{
        window.removeEventListener('popstate',nativeHistory)
        l.returning?.stop(true)
        window.removeEventListener('message',accept);window.removeEventListener('offline',offline)
        document.removeEventListener('visibilitychange',disappear)
        stop();stopMask();clearTimeout(l.age)
      }
    },[])
    React.useLayoutEffect(()=>{
      if(!active){
        if(l.pending){stop();update({phase:l.view.shown?'hidden':null,age:l.view.shown})}
        return
      }
      if(l.opened&&entry!==l.originVisit){clear();return}
      armReturn()
    },[active,entry])
    React.useLayoutEffect(()=>{
      if(l.focusOnClose&&view.mode==='closed'){
        l.focusOnClose=false;loadButton.current?.focus({preventScroll:true})
      }
      if(l.focusOnLoad&&view.mode==='opened'){
        l.focusOnLoad=false;refreshButton.current?.focus({preventScroll:true})
      }
    },[view.mode])
    if(!keepPublicStockDirectory('stocks'))return null
    const failed=statusText[view.phase]
    return <div className="public-dir-quotes" data-directory-phase={view.phase??'idle'} data-directory-verified={view.shown||undefined}>
      <div className="public-dir-quotes-bar">
        {view.mode==='closed'?<>
          <button type="button" ref={loadButton} onClick={begin}>加载目录报价</button>
          <p>{config.fixture&&'合成 · 非实盘。'}点击才连接；筛选词不外发。</p>
        </>:<>
          <button type="button" ref={refreshButton} onClick={begin} aria-disabled={view.phase==='loading'||view.masking}>
            {view.shown?'刷新报价':'重试目录报价'}
          </button>
          <button type="button" onClick={()=>clear({refocus:true})}>收起报价</button>
          <p>仅按需刷新。换表成功会清除筛选；失败不延长旧报价时限。</p>
        </>}
      </div>
      {(view.phase||view.shown)&&<p className="public-dir-quote-status" role="status">
        {config.fixture&&<strong>合成 · 非实盘。 </strong>}
        {view.phase==='loading'?'正在核验单批目录报价。':failed??(view.phase==='partial'?'目录快照仅含部分标的。来源、延迟与各股美东成交时间见表内。':'目录报价快照。来源、延迟与各股美东成交时间见表内。')}
        {view.shown&&(view.age||view.phase!==view.shownPhase)?' 保留原表；过期报价会隐藏。':null}
      </p>}
      {view.mode==='opened'&&<iframe key={serial} ref={wrapper} {...bridgeProps(config)}
        className="public-dir-quote-frame" title="固定股市目录、成交价格与筛选"
        referrerPolicy="no-referrer" tabIndex={view.shown?0:-1} aria-hidden={!view.shown||undefined}
        data-directory-masking={view.masking||undefined}/>}
    </div>
  }
}
