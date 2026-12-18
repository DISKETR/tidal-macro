import {chartAmount,isDay,marketStamp} from './watchMarketDetailModel.js'
import {utcKey} from './watchHistoryControl.js'

const reasons={
  provider_rate_limit:'来源请求过于频繁',provider_unavailable:'暂时无法连接来源',
  metric_not_available:'来源没有这个指标',provider_redirect_rejected:'来源请求被拒绝',metric_request_rejected:'来源请求被拒绝',
  provider_auth:'来源凭据无法验证',feed_not_entitled:'账户没有该数据的权限',provider_not_configured:'未配置 Finnhub',
  metric_incomplete:'来源未同时提供可核实的高低点和日期',metric_symbol_unverified:'来源返回的股票代码未核实',forbidden:'无法访问当前私有服务',
}
const valid=n=>Number.isFinite(n)&&n>0&&n<=Number.MAX_SAFE_INTEGER
export function week52Data(data,id){
  if(data?.symbol!==id||data.source!=='finnhub')return null
  if(data.status==='unavailable')return {reason:reasons[data.reason]||'来源未返回可核实的数据'}
  if(!['fresh','cached','stale'].includes(data.status)||data.denomination!=='source_unit_unverified'||
     !valid(data.high)||!valid(data.low)||data.high<data.low||!isDay(data.highDate)||!isDay(data.lowDate)||!utcKey(data.queriedAt))return null
  return {high:data.high,highDate:data.highDate,low:data.low,lowDate:data.lowDate,queriedAt:data.queriedAt,status:data.status,
    reason:data.status==='stale'?reasons[data.reason]||'最近刷新失败':null}
}
export function createWeek52(React){
  return function Week52({id,client,refresh}){
    const [state,set]=React.useState(null),key=id+'|'+refresh
    React.useEffect(()=>{
      const c=new AbortController()
      client.detail(id,'52-week',null,c.signal).then(v=>{
        if(!c.signal.aborted)set({key,data:week52Data(v,id)})
      },e=>{
        if(!c.signal.aborted)set({key,reason:reasons[e?.body?.error]||
          (e?.status===404?'当前服务版本未提供该指标':'未能取得可信范围')})
      })
      return ()=>c.abort()
    },[client,key,id])
    const current=state?.key===key?state:null,data=current?.data
    return <section className="watch-section watch-week52" aria-label="52周区间"><h3>52 周区间 <small>Finnhub</small></h3>
      {data?.high?<><dl><div><dt>52周最高</dt><dd>{chartAmount(data.high)} · {data.highDate}</dd></div>
       <div><dt>52周最低</dt><dd>{chartAmount(data.low)} · {data.lowDate}</dd></div></dl>
       <small>{data.status==='stale'?'旧缓存（'+data.reason+'） · ':data.status==='cached'?'缓存 · ':''}查询于 {marketStamp(data.queriedAt)}（不是供应商数据截至时间）。来源原数值，币种未核实，不与 IEX 报价直接比较。</small></>:
      <p role="status">{current?(data?.reason||current.reason||'没有可核实的52周区间'):'正在查询52周区间…'}</p>}
    </section>
  }
}
