
import {useStockArchive} from './stockResearch/marketPanels.jsx'
import {deriveStockResearch} from './stockResearch/model.mjs'
import {createStockResearchPanels} from './stockResearch/panels.jsx'

const TABS=Object.freeze([['price','价格'],['info','信息'],['data','数据'],['issuer','公司']])
const detailsId='stock-directory-detail-title'

export function createPublicStockWorkbench(React,PublicStockDisplay,Official){
  const {RelatedNews,IssuerResearch}=createStockResearchPanels(React)
  function PublicStockWorkbench({row,heading,onBack,macroNotice,research}){
    const archive=useStockArchive(React)
    const [tab,setTab]=React.useState('price')
    const [more,setMore]=React.useState(false)
    const tablist=React.useRef(null)
    const change=(id,focus=false)=>{
      setTab(id)
      if(focus)tablist.current?.querySelector('[data-stock-tab="'+id+'"]')?.focus()
    }
    const onTabKey=e=>{
      const i=TABS.findIndex(([id])=>id===tab)
      if(e.key==='ArrowRight')change(TABS[(i+1)%TABS.length][0],true)
      else if(e.key==='ArrowLeft')change(TABS[(i+TABS.length-1)%TABS.length][0],true)
      else if(e.key==='Home')change(TABS[0][0],true)
      else if(e.key==='End')change(TABS.at(-1)[0],true)
      else return
      e.preventDefault()
    }
    const verifiedResearch=deriveStockResearch(row,research)
    const fullName=row.symbol+' · '+(row.name||'身份待核实')
    return <section className="panel stock-directory stock-dir-detail stock-workbench" aria-labelledby={detailsId}>
      <header className="stock-workbench-symbol">
        <button type="button" aria-label="返回股市目录" onClick={onBack}>←</button>
        <div>
          <h1 id={detailsId} aria-label={fullName} ref={heading} data-page-title="" tabIndex={-1}>{row.symbol}</h1>
          <p><span className="stock-workbench-label">公开证券</span><span className="stock-workbench-name">{row.name}</span></p>
        </div>
        <button type="button" onClick={()=>change('issuer',true)}>资料</button>
      </header>
      <div className="stock-workbench-tabs" role="tablist" aria-label="个股详情页面" ref={tablist} onKeyDown={onTabKey}>
        {TABS.map(([id,label])=><button type="button" role="tab" id={'work-tab-'+id} data-stock-tab={id}
          aria-controls={'work-panel-'+id} aria-selected={tab===id} tabIndex={tab===id?0:-1}
          key={id} onClick={()=>change(id)}>{label}</button>)}
      </div>
      <div className="stock-workbench-pane" id="work-panel-price" role="tabpanel" aria-labelledby="work-tab-price" hidden={tab!=='price'}>
        <PublicStockDisplay key={row.symbol} symbol={row.symbol} active={tab==='price'}/>

      </div>
      <div className="stock-workbench-pane stock-workbench-payload" id="work-panel-info" role="tabpanel" aria-labelledby="work-tab-info" hidden={tab!=='info'} tabIndex={0}>
        <h3>证券信息</h3>
        <dl className="stock-dir-detail-facts">
          <div><dt>代码</dt><dd>{row.symbol}</dd></div>
          <div><dt>挂牌市场</dt><dd>{row.market||'市场待核实'}</dd></div>
          <div><dt>证券类别</dt><dd>{row.type||'类型待核实'}</dd></div>
          <div><dt>{row.type?.startsWith('ETF')?'基金名称':'公司名称'}</dt><dd>{row.name||'身份待核实'}</dd></div>
        </dl>
        {row.symbol==='000660.KS'&&<p>韩国 KRX 普通股。发行人的韩元资料不适用于美国挂牌的 SKHY。</p>}
        {row.symbol==='SKHY'&&<p>美国挂牌的存托股票（ADS），不是韩国 KRX 的 000660 普通股。</p>}
        <RelatedNews research={verifiedResearch}/>
      </div>
      <div className="stock-workbench-pane stock-workbench-payload" id="work-panel-data" role="tabpanel" aria-labelledby="work-tab-data" hidden={tab!=='data'} tabIndex={0}>
        <h3>图表口径</h3>
        {archive?.find(row.symbol)&&<>
          <p>个股快照来自 Alpaca，数据日期为美东 {archive.date}。采集时间为北京时间 {archive.retrieved}，独立于页面右上角的宏观更新时间。</p>
          <p>列表按延迟 15 分钟的 SIP 接口原始记录展示。盘中、盘后成交与交易中心收盘记录分开标注，时间按美东显示到秒。快照价不代表当前可成交价格。Mac 约每 15 分钟尝试更新一次，网络和发布耗时会增加实际延迟。</p>
          <p>常规时段 {archive.open}–{archive.end} 的未复权分钟线按开盘时刻聚合。本次图表截至 {archive.through}。成交量以股计，最后一个周期可能短于所选时长，缺量不补零。</p>
          <p><a className="textlink" href="https://docs.alpaca.markets/us/reference/stocklatesttrades-1" rel="noopener noreferrer" referrerPolicy="no-referrer" target="_blank">成交数据说明 ↗</a>　<a className="textlink" href="https://docs.alpaca.markets/us/reference/stockbars" rel="noopener noreferrer" referrerPolicy="no-referrer" target="_blank">K 线数据说明 ↗</a></p>
        </>}
        <p>如果公开显示服务启用，它只展示来源核实的成交、分钟 K 线和股数成交量。不代表买卖价，也不展示未获授权的日K、延长时段、指标或收益。</p>
        <p>不提供 24 小时统计、未核收益、盘口、期权、资金流或交易。缺失不填零。</p>
        <p>浏览器只在明确加载后联系独立显示服务。图内标明来源、会话及截至时间；保留的旧画面不代表当前成交。</p>
        {macroNotice&&<details className="stock-workbench-macro public-stock-compact-macro">
          <summary>宏观缓存提示（与个股行情分开）</summary>
          <p>{macroNotice}</p>
        </details>}
      </div>
      <div className="stock-workbench-pane stock-workbench-payload" id="work-panel-issuer" role="tabpanel" aria-labelledby="work-tab-issuer" hidden={tab!=='issuer'} tabIndex={0}>
        <IssuerResearch row={row} research={verifiedResearch} Official={Official}/>
      </div>
      <nav className="stock-workbench-foot" aria-label="个股工作台导航">
        <button type="button" aria-expanded={more} aria-controls="work-footer-tools" onClick={()=>setMore(value=>!value)}>更多</button>
        <button type="button" onClick={onBack}>股市目录</button>
        <button type="button" onClick={()=>change('data',true)}>数据口径</button>
      </nav>
      <div className="stock-workbench-details" id="work-footer-tools" hidden={!more}>
        <button type="button" onClick={()=>change('price',true)}>返回价格与图表</button>
        <button type="button" onClick={()=>change('issuer',true)}>查看公司资料</button>
      </div>
    </section>
  }
  return PublicStockWorkbench
}
