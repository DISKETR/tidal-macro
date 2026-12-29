import {isNvdaRoute} from './nvdaRoute.js'
import {deskId,readRoute} from './state.js'
import {hasPin} from './evidence.js'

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
const shortcuts=[['home','总览'],['stocks','股市'],['watchlist','自选'],['calendar','日历'],['tracking','跟踪']]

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
    React.useLayoutEffect(()=>{
      const active=list.current?.querySelector('[aria-current]')
      if (active) revealItem(active)
    },[selected,open])
    React.useEffect(()=>{
      if (!open) return
      const wide=matchMedia('(min-width: 1131px)')
      if (wide.matches) close()
      wide.addEventListener('change',close)
      return ()=>wide.removeEventListener('change',close)
    },[open,close])
    function button(id,short) {
      const item=items.get(id)
      if (!item) return null
      const {Icon,title,route}=item
      const current=id===selected
      // A selected shortcut can represent an active filter or a dated event.
      // Preserve that view on a repeated tap. The full menu remains a root link.
      const stay=short && (id===page || (id==='tracking' && isTrackingRoute(location.hash)))
      return <button type="button" key={id} aria-current={current?'page':undefined}
          className={current?'active':''} onClick={()=>{if (!stay) go(...route)}}>
        <Icon aria-hidden="true"/>{short || title}
      </button>
    }
    const side=<aside className={'side'+(open?' on':'')}>
      {open && <div className="drawerHead">
        <b>导航</b>
        <button type="button" className="icon" aria-label="关闭菜单" onClick={close}><CloseIcon size={18}/></button>
      </div>}
      <nav aria-label="主要导航" ref={list} onFocus={e=>revealItem(e.target)}>
        {sections.map(([label,ids])=><div key={label} role="group" aria-label={label}>
          <small aria-hidden="true">{label}</small>
          {ids.map(id=>button(id))}
        </div>)}
      </nav>
      <div className="sideFoot">
        <ClockIcon size={16}/>
        <div>北京时间<small><Clock/></small></div>
      </div>
    </aside>
    const quick=page!=='stock' && page!=='market-stock' && page!=='replay'
    return <>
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
