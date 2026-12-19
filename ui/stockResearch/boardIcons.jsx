const paths={
  moon:'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
  sun:'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5',
  info:'M21.25 12a9.25 9.25 0 1 1-18.5 0 9.25 9.25 0 1 1 18.5 0ZM12 11v5m0-9v.2',
  star:'m12 2 3 6.4 7 .9-5.1 5 1.2 7-6.1-3.4-6.1 3.4 1.2-7-5.1-5 7-.9z',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  refresh:'M20 7V3m0 4h-4m4 0a9 9 0 1 0 1 8',
  candle:'M6 2v4m0 12v4M3 6h6v12H3zM17 2v8m0 6v6m-3-12h6v6h-6z',
  left:'m15 5-7 7 7 7',right:'m9 5 7 7-7 7',down:'m6 9 6 6 6-6',
  back:'M20 12H4m7-7-7 7 7 7',close:'M5 5l14 14M5 19 19 5',
  expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  collapse:'M9 3v6H3m12-6v6h6M3 15h6v6m12-6h-6v6',
  line:'M3 4v16h18M5 15l5-6 4 3 6-8',
}
const colors=['#85c1ff','#f0b37d','#c2a5fe','#62d3bf','#b6ce70','#e895b0','#97aac4']
export function boardIcons(React){
  function Icon({name,size=18,solid=false}){
    return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={solid?'currentColor':'none'}
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
  }
  function Badge({symbol}){
    const color=colors[[...symbol].reduce((s,c)=>s+c.charCodeAt(0),0)%colors.length]
    return <span className="mb-badge" aria-hidden="true" style={{color,backgroundColor:color+'1c'}}>{symbol==='000660.KS'?'SK':symbol.slice(0,2)}</span>
  }
  function Star({symbol,store,board=false}){
    const checked=store.items.includes(symbol),label=(board?(checked?'移出自选 ':'加入自选 '):(checked?'取消关注 ':'关注 '))+symbol
    return <button type="button" className="mb-star" aria-label={label} title={label+' · 仅此浏览器'}
      data-favorite={symbol} aria-pressed={checked} onClick={()=>store.toggle(symbol)}><Icon name="star" solid={checked}/></button>
  }
  return {Icon,Badge,Star}
}
