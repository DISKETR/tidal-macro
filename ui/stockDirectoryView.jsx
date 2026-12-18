import {STOCK_DIRECTORY,filterStockDirectory} from './stockDirectory.js'

export function createStockDirectory(React) {
  return function StockDirectory(){
    const [query,setQuery]=React.useState('')
    const search=React.useRef(null)
    const rows=filterStockDirectory(query)
    return <section className="panel stock-directory" aria-labelledby="stock-directory-title">
      <header className="stock-dir-head">
        <small>市场目录 · 固定 {STOCK_DIRECTORY.length} 个标的</small>
        <h2 id="stock-directory-title" data-page-title="" tabIndex={-1}>股市</h2>
        <p><strong>暂无站内行情。</strong>这里提供股票及基金代码和官方资料，不连接行情接口。官方资料链接在新标签页打开。</p>
      </header>
      <div className="stock-dir-tools">
        <label htmlFor="stock-directory-filter">搜索代码或名称</label>
        <div><input id="stock-directory-filter" ref={search} type="search" value={query} autoComplete="off" spellCheck={false}
          placeholder="例如 NVDA、海力士" maxLength={80} onChange={e=>setQuery(e.target.value)}/>
          {query&&<button type="button" className="textlink" onClick={()=>{
            search.current?.focus({preventScroll:true});setQuery('')
          }}>清空</button>}</div>
        <p role="status" aria-live="polite">{rows.length?'显示 '+rows.length+' / '+STOCK_DIRECTORY.length+' 个标的':'未找到匹配的标的。可以换一个代码或名称。'}</p>
      </div>
      {rows.length>0&&<ul className="stock-dir-list" role="list" aria-label="固定标的">
        {rows.map(({symbol,name,market,type,url})=><li key={symbol} data-stock-code={symbol}>
          <div className="stock-dir-identity"><b>{symbol}</b><span>{name||'身份待核实'}</span></div>
          <div className="stock-dir-meta"><span>{market||'市场待核实'}</span><span>{type||'类型待核实'}</span></div>
          {url?<a className="textlink stock-dir-source" href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
            aria-label={'查看 '+symbol+' 官方资料（新标签页）'}>官方资料 <span aria-hidden="true">↗</span></a>
            :<small className="stock-dir-source">官方资料待核实</small>}
        </li>)}
      </ul>}
    </section>
  }
}
