import {STOCK_CODES,filterStockDirectory,stockShortName} from '../stockDirectory.js'
import {selectPublicQuote} from './publicQuote.js'

export {stockShortName as shortName}
const infoSymbol='000660.KS'

export const onPublicSite=()=>location.origin==='https://disketr.github.io'&&location.pathname.startsWith('/tidal-macro/')
export const initialBoard=Object.freeze({query:'',filter:'all',sort:'original',direction:1})
export const tone=n=>n>0?'positive':n<0?'negative':'unchanged'
const hundredths=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:false})
export const signed=(value,unit='')=>Number.isFinite(value)?(value>0?'+':'')+hundredths.format(value)+unit:'—'
export function rangePosition({price,low,high},session){
  if(session!=='regular'||![price,low,high].every(n=>Number.isFinite(n)&&n>0)||price<low||price>high)return null
  return high===low?50:(price-low)/(high-low)*100
}
export function boardInfo(settings,favorites){
  if(settings.filter!=='all'&&!(settings.filter==='favorites'&&favorites.includes(infoSymbol)))return []
  return filterStockDirectory(settings.query).filter(row=>row.symbol===infoSymbol)
}
export function boardRows(source,settings,favorites){
  const {filter,sort,direction}=settings
  const items=filterStockDirectory(settings.query).filter(row=>{
    if(row.symbol===infoSymbol)return false
    if(filter==='favorites')return favorites.includes(row.symbol)
    if(filter==='us')return !row.type?.startsWith('ETF')
    if(filter==='etf')return row.type?.startsWith('ETF')
    return true
  }).map(row=>{
    const feed=source[row.symbol]
    const selected=selectPublicQuote({symbol:row.symbol,q:feed?.quote,daily:feed?.daily,directory:feed,postRow:feed?.postRow})
    return {...row,feed,selected,values:selected.values}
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

// Clicks and search take the same snapshot of the currently painted rows.
// Save just codes, including the separate information item for return focus.
// The full sorted order is needed when the detail chooser leaves this scope.
export function boardSearch({store,entry,settings,rows,source,favorites,update}){
  const visible=rows.concat(boardInfo(settings,favorites)).map(r=>r.symbol)
  const filter=query=>update({...settings,query})
  filter.inScope=symbol=>visible.includes(symbol)
  filter.open=symbol=>{
    if(!STOCK_CODES.includes(symbol))return false
    const inside=filter.inScope(symbol)
    const all={...settings,filter:'all',query:''}
    const full=settings.filter==='all'&&!settings.query?visible:
      [...boardRows(source,all,favorites).map(r=>r.symbol),infoSymbol]
    if(!inside)update(all)
    store.save(entry,inside?settings:all,inside?visible:full,true,full)
    return true
  }
  return filter
}

// Keep the current chart open after its star is cleared. The original index
// remains a pivot, but removed symbols are no longer reachable by stepping.
export function boardSteps(order,symbol,favorites){
  const codes=order.filter(s=>s!==infoSymbol&&(!favorites||favorites.includes(s)||s===symbol))
  const index=codes.indexOf(symbol)
  if(index<0)return null
  const removed=favorites&&!favorites.includes(symbol)
  if(codes.length<2)return null
  return {previous:codes[index-1],next:codes[index+1],position:removed?'—':index+1,
    count:codes.length-(removed?1:0)}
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
  function save(entry,settings,order,source=true,full){
    if(!entry)return
    visits.delete(entry)
    visits.set(entry,{settings,order,source,full})
    if(visits.size>16)visits.delete(visits.keys().next().value)
  }
  return {useFavorites,favorites,save,get:entry=>visits.get(entry),rememberView,view:entry=>views.get(entry)}
}
