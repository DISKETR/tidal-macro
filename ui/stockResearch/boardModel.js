import {STOCK_CODES,filterStockDirectory} from '../stockDirectory.js'
import {marketDetail} from '../watchMarketDetailModel.js'

export const onPublicSite=()=>location.origin==='https://disketr.github.io'&&location.pathname.startsWith('/tidal-macro/')
export const initialBoard=Object.freeze({query:'',filter:'all',sort:'original',direction:1})
export const tone=n=>n>0?'positive':n<0?'negative':'unchanged'
export const signed=(value,unit='')=>Number.isFinite(value)?(value>0?'+':'')+value.toFixed(2)+unit:'—'
export function rangePosition({price,low,high},session){
  if(session!=='regular'||![price,low,high].every(n=>Number.isFinite(n)&&n>0)||price<low||price>high)return null
  return high===low?50:(price-low)/(high-low)*100
}
export function boardRows(source,settings,favorites){
  const {filter,sort,direction}=settings
  const items=filterStockDirectory(settings.query).filter(row=>{
    if(filter==='favorites')return favorites.includes(row.symbol)
    if(filter==='us')return row.symbol!=='000660.KS'
    if(filter==='etf')return row.type?.startsWith('ETF')
    return true
  }).map(row=>{
    const feed=source[row.symbol]
    return {...row,feed,values:marketDetail(row.symbol,feed?.quote)}
  })
  if(sort==='original')return items
  return items.sort((a,b)=>{
    if(sort==='code')return direction*a.symbol.localeCompare(b.symbol,'en')
    const x=a.values[sort],y=b.values[sort]
    if(!Number.isFinite(x)||!Number.isFinite(y))return Number.isFinite(x)?-1:Number.isFinite(y)?1:0
    if(a.values.day!==b.values.day)return a.values.day>b.values.day?-1:1
    return direction*(x-y)
  })
}
export function changeSort(settings,sort){
  const first=sort==='code'?1:-1
  if(settings.sort!==sort)return {...settings,sort,direction:first}
  if(settings.direction===first)return {...settings,direction:-first}
  return {...settings,sort:'original',direction:1}
}
export function validFavorites(raw){
  try{
    const list=JSON.parse(raw)
    if(Array.isArray(list))return [...new Set(list.filter(s=>STOCK_CODES.includes(s)))]
  }catch{}
  return []
}
export function createBoardState(React){
  const key='tidal.public.favorites.v1'
  let memory=null,temporary=false
  const visits=new Map()
  const views=new Map()
  function rememberView(entry,preferences){
    if(!entry)return
    views.set(entry,preferences)
    if(views.size>16)views.delete(views.keys().next().value)
  }
  function favorites(){
    if(memory===null){
      try{memory=validFavorites(localStorage.getItem(key))}catch{memory=[];temporary=true}
    }
    return memory
  }
  function useFavorites(){
    const [items,update]=React.useState(favorites)
    React.useEffect(()=>{
      const listener=e=>{
        if(e.key===key||e.key===null){
          if(!temporary)update(memory=validFavorites(e.newValue))
        }
      }
      window.addEventListener('storage',listener)
      return ()=>window.removeEventListener('storage',listener)
    },[])
    function toggle(symbol){
      if(!STOCK_CODES.includes(symbol))return
      memory=memory.includes(symbol)?memory.filter(s=>s!==symbol):[...memory,symbol]
      try{localStorage.setItem(key,JSON.stringify(memory));temporary=false}catch{temporary=true}
      update(memory)
    }
    return {items,toggle,temporary}
  }
  function save(entry,settings,order,source=true){
    if(!entry)return
    visits.delete(entry)
    visits.set(entry,{settings,order,source})
    if(visits.size>16)visits.delete(visits.keys().next().value)
  }
  return {useFavorites,save,get:entry=>visits.get(entry),rememberView,view:entry=>views.get(entry)}
}
