// The narrow menu uses the same native modal as search and the chart, so
// closed links cannot steal focus and Escape returns to the menu button.
export function createNavigation({React,links,Clock,ClockIcon,Modal,CloseIcon}) {
  const groups={0:'市场',3:'分析',7:'研究与学习',11:'系统'}
  return function Navigation({page,go,open,close}) {
    const selected=page==='stock' ? 'watchlist' : page==='story' ? 'news' : page==='asset' ? 'home' : page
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
        {links.map(([id,title,Icon],i)=><div key={id}>
          {groups[i] && <small>{groups[i]}</small>}
          <button aria-current={selected===id?'page':undefined} className={selected===id?'active':''}
              onClick={()=>go(id)}>
            <Icon/>{title}
          </button>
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
