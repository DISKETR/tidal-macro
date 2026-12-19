import {bridgeProps,chartMayCommit,displayPeriods,CHECK_MS,OLD_AFTER_MS,WATCHDOG_MS,command,readNotice,
  supportedSymbol,panDirection,publicRefreshEligible,showablePhase} from './publicDisplayWire.js'
import {PUBLIC_WORKBENCH_TYPOGRAPHY} from './chartExtras/publicWorkbenchTypography.js'

const config=__TIDAL_PUBLIC_DISPLAY__
export const hasPublicStockDisplay=()=>!!config?.origin&&config.origin!==config.pagesOrigin&&
  config.pagesOrigin===globalThis.location?.origin
const terminalPhases={
  empty:'这个时段没有可核实的成交、K线与成交量。',
  stale:'数据服务没有确认新鲜成交。不会补填或把旧价冒充当前价。',
  unavailable:'数据服务暂不可用或未通过核验。',
  'no-signal':'无法确认图表已加载。内容拦截、浏览器隐私限制或网络故障都可能造成空白，可手动重试。',
  offline:'网络已断开。不会自动替换已有图表。',
}
const periods=displayPeriods(config)
const periodOf=p=>periods.find(([key])=>key===p)?.[1]
const windowLabel=t=>t.period==='1d'?(t.window?'更早纽约日期区间 '+t.window:'最近纽约日期区间'):
  t.window?'历史窗口 '+t.window:'最新窗口'
const labelTuple=t=>periodOf(t.period)+' · '+windowLabel(t)
export function createPublicStockDisplay(React){
  function PublicStockDisplay({symbol,active=true}){
    const [opened,setOpened]=React.useState(false),[serial,setSerial]=React.useState(0)
    const [data,setData]=React.useState({requested:{symbol,period:'1m',window:0},shown:null,phase:'idle',paused:false,expired:false,interaction:null})
    const [tools,setTools]=React.useState(false),[expanded,setExpanded]=React.useState(false)
    const iframe=React.useRef(null),stage=React.useRef(null),lastFocus=React.useRef(null),close=React.useRef(null),
      open=React.useRef(null),toolsButton=React.useRef(null),container=React.useRef(null),focusIntent=React.useRef(null)
    const moving=React.useRef(null),running=React.useRef({opened:false,active,connected:false,inView:false,
      ticket:0,shownTicket:null,pending:null,wait:null,timer:null,age:null,state:data})
    running.current.active=active
    const current=()=>running.current
    function update(changes){
      const l=current()
      l.state={...l.state,...changes}
      setData(l.state)
    }
    function positiveRect(){
      const rect=stage.current?.getBoundingClientRect()
      return !!rect&&rect.width>0&&rect.height>0&&rect.bottom>0&&rect.top<document.documentElement.clientHeight&&
        rect.right>0&&rect.left<document.documentElement.clientWidth
    }
    function canOperate(manual){
      const l=current()
      return l.opened&&l.active&&document.visibilityState==='visible'&&navigator.onLine!==false&&!moving.current&&(manual||positiveRect())
    }
    function childGate(){
      const l=current()
      if(l.shownTicket===null||!l.state.interaction)return null
      const probe=iframe.current?.contentWindow?.currentTidalInteractionV1
      return typeof probe==='function'?probe(l.shownTicket)||l.state.interaction:l.state.interaction
    }
    function eligible(){
      const l=current(),s=l.state
      return publicRefreshEligible({opened:l.opened,active:l.active,visible:document.visibilityState==='visible',
        intersects:l.inView&&positiveRect(),online:navigator.onLine!==false,isLatest:s.requested.window===0&&s.requested.period!=='1d',
        paused:s.paused,dragging:!!moving.current||!!(s.interaction&&childGate()!=='current'),failed:!!terminalPhases[s.phase],
        ready:showablePhase(s.phase)&&!!s.shown&&document.activeElement!==iframe.current})
    }
    const tx=(op,item)=>iframe.current?.contentWindow?.postMessage(command(op,item.ticket,item.tuple),config.pagesOrigin)
    function cancelTimer(){
      const l=current()
      if(l.timer!==null)clearTimeout(l.timer)
      l.timer=null
    }
    function cancelPending(restore=true){
      const l=current(),p=l.pending
      if(l.wait!==null)clearTimeout(l.wait)
      l.wait=null;l.pending=null
      if(p&&l.connected)tx('cancel',p)
      if(p&&restore&&l.state.phase==='loading')update({requested:l.state.shown||l.state.requested,phase:l.state.shown?l.state.shownPhase:'idle'})
    }
    function armAge(){
      const l=current()
      if(l.age!==null)clearTimeout(l.age)
      l.age=setTimeout(()=>{if(l.state.shown?.window===0&&l.state.shown.period!=='1d')update({expired:true})},OLD_AFTER_MS)
    }
    function sync(){
      const l=current()
      if(!eligible()){cancelTimer();return}
      if(l.timer===null&&!l.pending)l.timer=setTimeout(()=>{
        l.timer=null
        if(eligible())request(l.state.requested,'auto')
      },CHECK_MS)
    }
    function request(tuple,how='manual',control=null){
      const l=current()
      if(!l.opened||!l.active||!hasPublicStockDisplay())return
      if(navigator.onLine===false){update({phase:'offline',expired:!!l.state.shown});return}
      if(how==='auto'&&!eligible())return
      cancelTimer();cancelPending(false)
      if(control)control.focus({preventScroll:true})
      const p={tuple,ticket:++l.ticket,how,control}
      l.pending=p
      update({requested:tuple,phase:'loading'})
      if(l.connected)tx('prepare',p)
      l.wait=setTimeout(()=>{
        if(l.pending!==p)return
        cancelPending(false);update({phase:'no-signal',expired:!!l.state.shown})
      },WATCHDOG_MS+1200)
    }
    React.useEffect(()=>{
      if(!hasPublicStockDisplay()||!supportedSymbol(symbol))return
      const l=current()
      function accept(event){
        const m=readNotice(event,config.pagesOrigin,iframe.current?.contentWindow)
        if(!m||!l.opened)return
        if(m.op==='hello'){
          l.connected=true
          if(l.pending&&l.active&&document.visibilityState==='visible'&&navigator.onLine!==false)tx('prepare',l.pending)
          return
        }
        if(m.op==='interaction'){
          if(m.ticket!==l.shownTicket||!l.state.interaction)return
          update({interaction:m.state})
          cancelTimer()
          if(m.state!=='current'&&l.pending?.how==='auto')cancelPending()
          sync()
          return
        }
        const p=l.pending
        if(!p||m.ticket!==p.ticket)return
        const gate=childGate()
        if(showablePhase(m.phase)&&canOperate(p.how==='manual')&&
           chartMayCommit(gate,p,!!p.control&&document.activeElement===p.control,l.state.shown)&&
           (p.how==='manual'||(!l.state.paused&&l.state.requested.window===0&&l.state.requested.period!=='1d'&&l.inView&&
           document.activeElement!==iframe.current&&(!gate||gate==='current')))){
          const commit=iframe.current?.contentWindow?.commitTidalDisplayV1
          if(typeof commit!=='function'||commit(p.ticket)!==true){
            cancelPending(false);update({phase:'no-signal',expired:!!l.state.shown});return
          }
          l.pending=null
          if(l.wait!==null)clearTimeout(l.wait)
          l.wait=null;l.shownTicket=p.ticket
          const interaction=iframe.current?.contentWindow?.currentTidalInteractionV1?.(p.ticket)||null
          update({shown:p.tuple,shownPhase:m.phase,phase:m.phase,expired:false,interaction})
          armAge();sync()
          return
        }
        if(showablePhase(m.phase)){cancelPending();sync();return}
        cancelPending(false);cancelTimer()
        update({phase:m.phase,expired:!!l.state.shown})
      }
      function visibility(){
        if(document.visibilityState!=='visible'){cancelTimer();cancelPending();return}
        sync()
      }
      const pagehide=()=>{cancelTimer();cancelPending()}
      function offline(){
        if(!l.opened)return
        const before=l.state.phase
        if(before!=='offline'){
          // A browser connection flap must not undo a previously verified
          // terminal failure. Only an established frame or interrupted
          // automatic attempt earns auto-resumption.
          const interruptedAuto=before==='loading'&&l.pending?.how==='auto'
          l.afterNetwork=l.state.shown&&(showablePhase(before)||interruptedAuto)?
            l.state.shownPhase:terminalPhases[before]?before:'no-signal'
        }
        cancelTimer();cancelPending(false)
        update({phase:'offline',expired:!!l.state.shown})
      }
      function online(){
        if(l.state.phase==='offline'){
          update({phase:l.afterNetwork||'no-signal',expired:!!l.state.shown})
          l.afterNetwork=null
        }
        sync()
      }
      const refocus=()=>{cancelTimer();sync()}
      window.addEventListener('message',accept)
      window.addEventListener('offline',offline)
      window.addEventListener('online',online)
      window.addEventListener('pagehide',pagehide)
      document.addEventListener('visibilitychange',visibility)
      document.addEventListener('focusin',refocus)
      window.addEventListener('focus',refocus)
      document.addEventListener('pointerup',refocus,true)
      return ()=>{
        cancelTimer();cancelPending(false);if(l.age!==null)clearTimeout(l.age)
        window.removeEventListener('message',accept)
        window.removeEventListener('offline',offline)
        window.removeEventListener('online',online)
        window.removeEventListener('pagehide',pagehide)
        document.removeEventListener('visibilitychange',visibility)
        document.removeEventListener('focusin',refocus)
        window.removeEventListener('focus',refocus)
        document.removeEventListener('pointerup',refocus,true)
      }
    },[symbol])
    React.useEffect(()=>{
      const l=current()
      if(!opened||!stage.current){l.inView=false;return}
      if(!active){l.inView=false;cancelTimer();cancelPending();return}
      if(typeof IntersectionObserver!=='function')return
      const io=new IntersectionObserver(entries=>{
        l.inView=entries.some(entry=>entry.target===stage.current&&entry.isIntersecting&&entry.intersectionRatio>=.01)
        if(!l.inView&&l.pending?.how==='auto')cancelPending()
        sync()
      },{threshold:[0,.01]})
      io.observe(stage.current)
      return ()=>{io.disconnect();l.inView=false;cancelTimer()}
    },[opened,active,expanded])
    React.useLayoutEffect(()=>{
      if(expanded){
        const previous=document.body.style.overflow
        document.body.style.overflow='hidden';close.current?.focus({preventScroll:true})
        return ()=>{document.body.style.overflow=previous}
      }
      if(lastFocus.current){lastFocus.current.focus({preventScroll:true});lastFocus.current=null}
    },[expanded])
    React.useLayoutEffect(()=>{
      if(focusIntent.current==='open'&&opened)toolsButton.current?.focus({preventScroll:true})
      else if(focusIntent.current==='close'&&!opened)open.current?.focus({preventScroll:true})
      focusIntent.current=null
    },[opened])
    function activate(){
      const l=current()
      l.opened=true;focusIntent.current='open';setOpened(true)
      request(l.state.requested)
    }
    function retry(){
      const l=current()
      if(!l.connected&&!l.state.shown)setSerial(n=>n+1)
      request(l.state.requested)
    }
    function deactivate(){
      const l=current()
      cancelTimer();cancelPending(false)
      if(l.age!==null)clearTimeout(l.age)
      l.opened=false;l.connected=false;l.inView=false;l.shownTicket=null;moving.current=null
      focusIntent.current='close';setExpanded(false);setTools(false);setOpened(false)
      update({phase:'idle',shown:null,expired:false,paused:false,interaction:null})
    }
    function switchPeriod(period,control){
      const l=current(),old=l.state.requested
      if(old.period===period&&old.window===0&&l.state.phase==='ready'&&l.state.shown?.period===period)return
      request({symbol,period,window:0},'manual',control)
    }
    function moveWindow(step,control){
      const old=current().state.shown||current().state.requested
      const next=Math.max(0,Math.min(2,step==='latest'?0:old.window+step))
      if(next!==old.window)request({...old,window:next},'manual',control)
    }
    function onDown(e){
      if(!e.isPrimary||e.button!==0||moving.current)return
      moving.current={id:e.pointerId,x:e.clientX,y:e.clientY,held:false,vertical:false}
      cancelTimer();cancelPending()
    }
    function onMove(e){
      const p=moving.current
      if(!p||p.id!==e.pointerId||p.held||p.vertical)return
      const dx=e.clientX-p.x,dy=e.clientY-p.y
      if(Math.abs(dy)>14&&Math.abs(dy)>Math.abs(dx)*1.15){p.vertical=true;return}
      if(Math.abs(dx)>20&&Math.abs(dx)>Math.abs(dy)*1.25){p.held=true;e.currentTarget.setPointerCapture?.(e.pointerId)}
    }
    function end(e,commit=false){
      const p=moving.current
      if(!p||e&&p.id!==e.pointerId)return
      moving.current=null
      if(commit&&!p.vertical){const dx=panDirection(e.clientX-p.x,e.clientY-p.y);if(dx)moveWindow(dx)}
      sync()
    }
    function togglePaused(){
      const l=current()
      cancelTimer()
      if(!l.state.paused&&l.pending?.how==='auto')cancelPending()
      update({paused:!l.state.paused})
      sync()
    }
    function chartKeys(e){
      const keys={ArrowLeft:1,ArrowRight:-1,Home:'latest'}
      if(!Object.hasOwn(keys,e.key)||e.shiftKey||e.altKey||e.ctrlKey||e.metaKey)return
      e.preventDefault();moveWindow(keys[e.key],e.currentTarget)
    }
    function closeExpanded(){setExpanded(false);setTools(false)}
    function panelKeys(e){
      if(e.key==='Escape'){
        if(tools){setTools(false);toolsButton.current?.focus();return}
        if(expanded)closeExpanded()
        return
      }
      if(e.key!=='Tab'||!expanded)return
      const visible=[...container.current.querySelectorAll('button:not([disabled]),[tabindex="0"],iframe')]
        .filter(node=>node.getClientRects().length>0)
      if(e.shiftKey&&document.activeElement===visible[0]){e.preventDefault();visible.at(-1)?.focus()}
      else if(!e.shiftKey&&document.activeElement===visible.at(-1)){e.preventDefault();visible[0]?.focus()}
    }
    const consent=hasPublicStockDisplay()&&supportedSymbol(symbol)
    if(!consent)return <section className="stock-directory stock-dir-detail-notice" aria-label="行情可用性">
      <h3>暂无站内行情</h3><p>{symbol==='000660.KS'?'不支持韩国 000660 普通股的站内价格、图表或成交量。':'尚未配置已审核的公开行情服务；不会尝试连接任何行情源。'}</p></section>
    const displayed=data.shown||data.requested
    const browsing=!!data.interaction&&data.interaction!=='current'
    const status=data.phase==='partial'?
      ('部分行情可用，请查看图内缺项说明。'+(data.expired?' 这是上次核实画面。':' 以图内时间为准。')):
      data.phase==='ready'?
      (data.expired?'保留上次成功画面，当前新鲜度未确认。以图内来源时间为准。':
        data.paused?'已暂停自动刷新。以图内来源时间为准。':browsing?'保留图中位置。回到窗尾并离开图表后恢复核验。':data.requested.window?'历史窗口，不是当前价格。':'展示服务已确认可显示。以图内来源和截至时间为准。'):
      data.phase==='loading'?'正在核验图表。如有旧图，继续保留原有时间，不代表已更新。':
      terminalPhases[data.phase]?(terminalPhases[data.phase]+(data.shown?' 保留上一张核实图，周期和时间未更新。':'')):'尚未加载行情。'
    const hasVerifiedCompactStatus=!!data.shown&&(showablePhase(data.phase)||data.phase==='loading')
    const condensed=hasVerifiedCompactStatus?[
      windowLabel(data.shown),
      data.phase==='loading'?'核验中，保留原图':data.expired?'保留旧图':data.paused?'已暂停':browsing?'保留图中位置':data.phase==='partial'?'部分可用':null,
      data.phase==='partial'?'缺项及时间见图':'截至见图内'
    ].filter(Boolean).join(' · '):null
    return <section ref={container} className="stock-display-fixture public-market-display" data-stock-chart-expanded={expanded||undefined}
      data-workbench-typography={!!data.shown||undefined}
      role={expanded?'dialog':undefined} aria-modal={expanded||undefined} aria-label={expanded?'全屏行情':'公开行情'}
      onKeyDown={panelKeys}>
      {data.shown&&<style>{PUBLIC_WORKBENCH_TYPOGRAPHY}</style>}
      {!opened?<div className="public-market-intro">
        {config.fixture&&<strong>合成联调 · 不是实盘</strong>}
        <p>价格、K线和股数成交量由独立服务展示。点击后浏览器会连接该服务并暴露通常的网络信息；本站不发送搜索文字、账户或浏览器存储。</p>
        <button ref={open} type="button" onClick={activate}>加载公开行情</button>
      </div>:<>
        <div className="stock-workbench-controls">
          <div className="stock-display-periods" role="group" aria-label="每根K线周期">
            {periods.map(([p,name])=><button key={p} type="button" onClick={event=>switchPeriod(p,event.currentTarget)}
              aria-pressed={p===displayed.period}>{name}</button>)}
          </div>
          <div className="stock-workbench-chart-actions">
            <button type="button" ref={toolsButton} aria-expanded={tools} aria-controls="public-market-tools" onClick={()=>setTools(v=>!v)}>更多 ⌄</button>
            {expanded?<button type="button" ref={close} aria-label="退出全屏图表" onClick={closeExpanded}>×</button>:
              <button type="button" aria-label="全屏图表" onClick={e=>{lastFocus.current=e.currentTarget;setTools(false);setExpanded(true)}}>⛶</button>}
          </div>
          <div className="stock-workbench-toolbox" id="public-market-tools" hidden={!tools}>
            <button type="button" disabled={displayed.period==='1d'} onClick={togglePaused}>{data.paused?'恢复自动刷新':'暂停自动刷新'}</button>
            <button type="button" onClick={retry}>重新核验</button>
            <button type="button" onClick={deactivate}>收起公开行情</button>
            <p>{displayed.period==='1d'?'日K仅为合成纽约日期区间。只手动核验；不显示当前价。':
              '最新窗可见时约10秒核验。读点、横拖或保留图中位置时暂停；回到窗尾并离开图表后恢复。图不会因断网或未经核验的回复被替换。'}</p>
          </div>
        </div>
        <div className="public-market-status" data-market-phase={data.phase} data-mobile-status={hasVerifiedCompactStatus||undefined}>
          {config.fixture&&<strong className="public-market-fixture-tag"><span>合成联调 · 不是实盘</span>
            {hasVerifiedCompactStatus&&<span className="public-market-status-short">合成 · 非实盘</span>}</strong>}
          <p role="status">{hasVerifiedCompactStatus?<><span>{status} {data.shown&&labelTuple(data.shown)}</span>
            <span className="public-market-status-short">{condensed}</span></>:<>{status} {data.shown&&labelTuple(data.shown)}</>}</p>
          {!!terminalPhases[data.phase]&&<button type="button" onClick={retry}>重试</button>}
        </div>
        <div className="stock-display-fixture-plot" ref={stage} data-intraday="true"
          data-minute-geometry={!!data.shown&&data.shown.period!=='1d'||undefined} data-interactive={!!data.interaction||undefined}>
          <iframe key={serial} ref={iframe} {...bridgeProps(config)} title={symbol+' 价格、K线及成交量'}
            referrerPolicy="no-referrer" data-verified={!!data.shown}/>
          {data.shown&&!data.interaction&&<div className="stock-display-fixture-gesture" aria-hidden="true"
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={e=>end(e,true)}
            onPointerCancel={e=>end(e)} onLostPointerCapture={e=>{if(e.target===e.currentTarget)end(e)}} onPointerLeave={e=>{if(!moving.current?.held)end(e)}}/>}
          {!data.shown&&<p className="public-market-placeholder" aria-hidden="true">{data.phase==='loading'?'核验中…':'当前没有已确认的图表'}</p>}
        </div>
        <div className="stock-display-window" role="group" tabIndex={0} aria-label="历史窗口，使用按钮或左右方向键" onKeyDown={chartKeys}>
          <button type="button" aria-disabled={displayed.window>=2} onClick={event=>moveWindow(1,event.currentTarget)}>更早</button>
          <span>{labelTuple(displayed)}</span>
          <button type="button" aria-disabled={displayed.window===0} onClick={event=>moveWindow(-1,event.currentTarget)}>较新</button>
          <button type="button" aria-disabled={displayed.window===0} onClick={event=>moveWindow('latest',event.currentTarget)}>回最新</button>
        </div>
      </>}
    </section>
  }
  return PublicStockDisplay
}
