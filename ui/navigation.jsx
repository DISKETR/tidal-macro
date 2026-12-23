import {deskId,readRoute} from './state.js'

// The narrow menu uses the same native modal as search and the chart, so
// closed links cannot steal focus and Escape returns to the menu button.
export function createNavigation({React,links,Clock,ClockIcon,Modal,CloseIcon}) {
  const groups=new Map([['home','市场'],['btc','分析'],['atlas','研究与学习'],['sources','系统']])
  return function Navigation({page,go,open,close}) {
    const [,focus,query]=readRoute(location.hash)
    const desk=page==='asset' && deskId(focus,query)
    const selected=page==='market-stock' ? 'stocks' : page==='stock' ? 'watchlist' : page==='story' ? 'news' : page==='asset' ? desk ? 'desk' : 'home' : page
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
