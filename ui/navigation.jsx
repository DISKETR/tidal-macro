import {isNvdaRoute} from './nvdaRoute.js'
import {deskId,readRoute} from './state.js'
import {hasPin} from './evidence.js'
import {writingNativeFragment} from './visit.js'

// A source citation must still pass through the evidence reader, even if
// incomplete. Never treat a malformed asset link as a personal workspace.
export function isTrackingRoute(hash) {
  return hash?.split('?')[0]==='#asset/tracking' && !hasPin(readRoute(hash)[2])
}

const sections=[
  ['交易工作台',['home','tracking','report','news','calendar']],
  ['市场行情',['stocks','watchlist','desk','btc']],
  ['宏观分析',['fed','cross','graph']],
  ['研究与复盘',['replay','learn','atlas']],
  ['系统',['sources']],
]
const shortcuts=[['home','总览'],['stocks','股市'],['watchlist','自选'],['calendar','经济日历'],['tracking','跟踪']]

function skipNavigation() {
  const content=document.querySelector('main.work .viewport')
  if (!content) return
  content.tabIndex=-1
  content.focus({preventScroll:true})
  window.scrollTo({top:0,behavior:'instant'})
}

function currentSection(page,hash) {
  if (page==='market-stock') return 'stocks'
  if (page==='stock') return 'watchlist'
  if (page==='story') return 'news'
  if (page!=='asset') return page
  if (isTrackingRoute(hash) || isNvdaRoute(hash)) return 'tracking'
  const [,focus,query]=readRoute(hash)
  return deskId(focus,query) ? 'desk' : 'home'
}

// Move the menu's own scrollbar only. A tall list must never move a
// restored reading position in the document behind it.
function revealItem(item) {
  const scroller=item.closest('nav')
  const rect=item.getBoundingClientRect()
  const bounds=scroller.getBoundingClientRect()
  if (rect.top<bounds.top+4) scroller.scrollTop+=rect.top-bounds.top-4
  else if (rect.bottom>bounds.bottom-4) scroller.scrollTop+=rect.bottom-bounds.bottom+4
}

// Both navigations stay mounted. A browser may blur the hidden button
// either before or after reporting the media change.
function transferMenuFocus({matches:wide},old=document.activeElement) {
  if (!old?.matches(wide?'.siteQuick button,.top .mobile':'.side:not(.on) button') ||
      !old.isConnected || old.clientWidth || !document.hasFocus() || document.querySelector('dialog[open]')) return
  const nav=document.querySelector(wide?'#siteNavigation':'.siteQuick')
  const id=old.dataset.section
  const next=id && nav?.querySelector(`[data-section="${id}"]`)
  const fallback=wide ? nav?.querySelector('[aria-current]') || nav?.querySelector('button') : document.querySelector('.top .mobile')
  ;(next || fallback)?.focus({preventScroll:true})
}

export function createNavigation({React,links=[],Clock,ClockIcon,Modal,CloseIcon}) {
  function Globe() {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2 12h20"/>
    </svg>
  }
  function Notes() {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M10 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4"/>
      <rect x="9" y="3" width="6" height="4" rx="1"/><path d="m8 14 3 3 5-6"/>
    </svg>
  }
  // Chart-only adapters create views without a navigation catalogue.
  // Read the shell's public directory or private watchlist only on mount.
  function menuItems() {
    const items=new Map(links.map(([id,title,Icon])=>[id,{title,Icon,route:[id]}]))
    items.set('desk',{title:'全球市场',Icon:Globe,route:['asset','desk-us10y',{through:null,chartFrom:null,chartTo:null,deskDay:null}]})
    items.set('tracking',{title:'研究跟踪',Icon:Notes,route:['asset','tracking']})
    return items
  }
  return function Navigation({page,go,open,close}) {
    const items=React.useMemo(menuItems,[])
    const selected=currentSection(page,location.hash)
    const list=React.useRef(null)
    const [more,setMore]=React.useState('')
    React.useLayoutEffect(()=>{
      const active=list.current?.querySelector('[aria-current]')
      if (active) revealItem(active)
    },[selected,open])
    React.useLayoutEffect(()=>{
      const nav=list.current
      if (!nav || open) return
      const hint=()=>{
        const below=nav.scrollHeight-nav.clientHeight-nav.scrollTop>1
        setMore(below?'below':nav.scrollTop>1?'above':'')
      }
      const resized=()=>{
        const current=nav.querySelector('[aria-current]')
        if (current && nav.clientHeight) revealItem(nav.contains(document.activeElement)?document.activeElement:current)
        hint()
      }
      const observer=new ResizeObserver(resized)
      observer.observe(nav)
      for (const group of nav.children) observer.observe(group)
      nav.addEventListener('scroll',hint,{passive:true})
      hint()
      return ()=>{observer.disconnect();nav.removeEventListener('scroll',hint)}
    },[open])
    React.useEffect(()=>{
      let frame
      function alignMenu() {
        if (writingNativeFragment()) return
        cancelAnimationFrame(frame)
        const old=document.activeElement
        const nav=old?.closest('.side:not(.on) nav,.siteQuick')
        // Only a menu that still owns focus can move it. A detail return,
        // evidence anchor or user action always retains its own target.
        if (!nav || history.state?.tidalSpot || history.state?.evidenceLink) return
        const hash=location.hash
        frame=requestAnimationFrame(()=>{
          if (location.hash!==hash || document.activeElement!==old || document.querySelector('dialog[open]')) return
          const current=nav.querySelector('[aria-current]')
          if (current && current!==old && current.clientWidth) current.focus({preventScroll:true})
        })
      }
      window.addEventListener('popstate',alignMenu)
      return ()=>{cancelAnimationFrame(frame);window.removeEventListener('popstate',alignMenu)}
    },[])
    React.useEffect(()=>{
      const wide=matchMedia('(min-width: 1131px)')
      if (open && wide.matches) close()
      const onChange=open ? close : transferMenuFocus
      const onBlur=e=>{
        if (!e.relatedTarget && document.activeElement===document.body) transferMenuFocus(wide,e.target)
      }
      wide.addEventListener('change',onChange)
      if (!open) document.addEventListener('focusout',onBlur)
      return ()=>{
        wide.removeEventListener('change',onChange)
        document.removeEventListener('focusout',onBlur)
      }
    },[open,close])
    function button(id,short) {
      const item=items.get(id)
      if (!item) return null
      const {Icon,title,route}=item
      const current=id===selected
      // A selected shortcut can represent an active filter or a dated event.
      // Preserve that view on a repeated tap. The full menu remains a root link.
      const stay=short && (id===page || (id==='tracking' && isTrackingRoute(location.hash)))
      return <button type="button" key={id} data-section={id} aria-current={current?'page':undefined}
          className={current?'active':''} onClick={()=>{if (!stay) go(...route)}}>
        <Icon aria-hidden="true"/>{short || title}
      </button>
    }
    function scrollMenu() {
      const nav=list.current
      if (!nav) return
      const step=Math.max(44,nav.clientHeight-44)
      nav.scrollTo({top:more==='above'?0:nav.scrollTop+step,behavior:'instant'})
    }
    const side=<aside className={'side'+(open?' on':'')} data-more={!open&&more||undefined}>
      {open && <div className="drawerHead">
        <b>导航</b>
        <button type="button" className="icon" aria-label="关闭菜单" onClick={close}><CloseIcon size={18}/></button>
      </div>}
      <nav id="siteNavigation" aria-label="主要导航" ref={list} onFocus={e=>revealItem(e.target)}>
        {sections.map(([label,ids])=><div key={label} role="group" aria-label={label}>
          <small aria-hidden="true">{label}</small>
          {ids.map(id=>button(id))}
        </div>)}
      </nav>
      <div className="sideFoot">
        <ClockIcon size={16}/>
        <div>北京时间<small><Clock/></small></div>
        {!open && more && <button type="button" className="menuHint" aria-controls="siteNavigation" onClick={scrollMenu}>
          <span aria-hidden="true">{more==='above'?'↑':'↓'}</span>
          {more==='above'?'上方菜单':'更多菜单'}
        </button>}
      </div>
    </aside>
    const quick=page!=='stock' && page!=='market-stock' && page!=='replay'
    return <>
      <button type="button" className="skipContent" onClick={skipNavigation}>跳至正文</button>
      {open ? <Modal name="站点导航" kind="menuDrawer" close={close}>{side}</Modal> : side}
      {quick && <nav className="siteQuick" aria-label="快捷导航" onFocus={e=>{
        const bar=document.querySelector('header.top')
        if (e.target.matches(':focus-visible') && e.target.getBoundingClientRect().top<bar?.getBoundingClientRect().bottom)
          e.target.scrollIntoView({block:'start',behavior:'instant'})
      }}>
        {shortcuts.map(([id,title])=>button(id,title))}
      </nav>}
    </>
  }
}
