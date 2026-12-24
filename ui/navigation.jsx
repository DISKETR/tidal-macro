import {deskId,readRoute} from './state.js'
import {hasPin} from './evidence.js'

// A source citation must still pass through the evidence reader, even if
// incomplete. Never treat a malformed asset link as a personal workspace.
export function isTrackingRoute(hash) {
  return hash?.split('?')[0]==='#asset/tracking' && !hasPin(readRoute(hash)[2])
}

// The narrow menu uses the same native modal as search and the chart, so
// closed links cannot steal focus and Escape returns to the menu button.
export function createNavigation({React,links,Clock,ClockIcon,Modal,CloseIcon}) {
  const groups=new Map([['home','市场'],['btc','分析'],['atlas','研究与学习'],['sources','系统']])
  return function Navigation({page,go,open,close}) {
    const [,focus,query]=readRoute(location.hash)
    const desk=page==='asset' && deskId(focus,query)
    const selected=isTrackingRoute(location.hash) ? 'tracking'
      : page==='market-stock' ? 'stocks' : page==='stock' ? 'watchlist' : page==='story' ? 'news' : page==='asset' ? desk ? 'desk' : 'home' : page
    React.useEffect(()=>{
      if (!open) return
      const wide=matchMedia('(min-width: 1131px)')
      if (wide.matches) close()
      wide.addEventListener('change',close)
      return ()=>wide.removeEventListener('change',close)
    },[open,close])
    const side=<aside className={'side'+(open?' on':'')}>
      {open && <div className="drawerHead">
        <b>导航</b>
        <button className="icon" aria-label="关闭菜单" onClick={close}><CloseIcon size={18}/></button>
      </div>}
      <nav aria-label="主要导航">
        {links.map(([id,title,Icon])=><div key={id}>
          {groups.has(id) && <small>{groups.get(id)}</small>}
          <button aria-current={selected===id?'page':undefined} className={selected===id?'active':''}
              onClick={()=>go(id)}>
            <Icon/>{title}
          </button>
          {id==='home' && <button aria-current={desk?'page':undefined} className={desk?'active':''}
              onClick={()=>go('asset','desk-us10y',{through:null,chartFrom:null,chartTo:null,deskDay:null})}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2 12h20"/>
            </svg>全球市场
          </button>}
          {id==='atlas' && <button aria-current={selected==='tracking'?'page':undefined}
              className={selected==='tracking'?'active':''} onClick={()=>go('asset','tracking')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="M10 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4"/>
              <rect x="9" y="3" width="6" height="4" rx="1"/><path d="m8 14 3 3 5-6"/>
            </svg>研究跟踪
          </button>}
        </div>)}
      </nav>
      <div className="sideFoot">
        <ClockIcon size={16}/>
        <div>北京时间<small><Clock/></small></div>
      </div>
    </aside>
    return open ? <Modal name="站点导航" kind="menuDrawer" close={close}>{side}</Modal> : side
  }
}
