// Hypothetical counterexamples, never tied to an unrevealed replay result.
export const drills=[
  {id:'fed',topic:'降息与 BTC',mistake:'忽略信贷风险',
    claim:'有人认为，只要降息，资金就会立刻流向 BTC。哪条证据最能挑战这个判断？',
    options:['短期政策利率确实下调','信用利差走阔，机构正卖出资产偿债','新闻标题称融资成本下降'],answer:1,
    why:'即使政策利率下降，借款人实际承受的风险溢价仍可能上升。先核对同一窗口的信用利差和融资压力。'},
  {id:'cpi',topic:'CPI 与预期',mistake:'混淆前值和预期',
    claim:'假设同口径 CPI 同比从 3.2% 降到 3.0%。哪条证据能推翻“降温幅度超预期”？',
    options:['公布前的同口径共识为 2.8%','上月读数高于本月','公布后有人把预测改成 3.0%'],answer:0,
    why:'实际值比前值低 0.2 个百分点，却比事前预期高 0.2 个百分点。核对预测发布时间与统计口径。'},
  {id:'gold',topic:'美元与黄金',mistake:'把相关性当定律',
    claim:'“美元与黄金不可能同时上涨。”哪一组观测可以直接反驳？',
    options:['美元指数今天涨，黄金上周涨','美元指数涨，本币计价的黄金涨','同一时段美元指数和美元计价的黄金均涨'],answer:2,
    why:'对齐时段和计价币后，同涨就足以否定绝对判断。偿债需要美元、避险买入黄金仍是两条待核实的解释。'},
  {id:'nasdaq',topic:'美股与 BTC',mistake:'以指数代替市场广度',
    claim:'纳指创新高，有人据此断定风险偏好全面回升。哪项最值得反查？',
    options:['上涨集中在少数权重股，等权指数下跌','其中一家权重公司创出新高','主流媒体报道了指数涨幅'],answer:0,
    why:'少数成分股能拉动整个指数。先查上涨家数与等权表现，再单独核对 BTC 资金流。'},
  {id:'etf',topic:'ETF 与现货',mistake:'用局部代替整体',
    claim:'“ETF 净流入足以抵消当天全部卖压。”哪组同窗证据最能动摇判断？',
    options:['一家基金持仓量很大','上月累计净流入为正','净申购为正，但同期现货价格下跌且主动卖出占优'],answer:2,
    why:'ETF 只是买方之一。区分持仓和净流量，并比较同一窗口；不能凭日终净额认定某分钟的买卖原因。'},
  {id:'war',topic:'冲突与流动性',mistake:'遗漏传导渠道',
    claim:'“地缘冲突必然带来宽松预期。”哪项最能挑战这个推断？',
    options:['避险话题的搜索量上升','油价跳升，利率市场同时下调了降息预期','两家媒体同时推送消息'],answer:1,
    why:'能源冲击也可能推高通胀压力。对照利率合约在事件前后的变化，区分传导假设与直接因果。'},
  {id:'fedwatch',topic:'公告前定价',mistake:'忽略信息时点',
    claim:'有人把当天全部涨幅归给晚间公告。哪项最能削弱这种归因？',
    options:['公告后评论普遍乐观','收盘价高于开盘价','大部分涨幅和利率重定价发生在公告前'],answer:2,
    why:'先按官方发布时间切开前后窗口。提前调仓可能来自预期变化，仍需排查同刻消息。'},
  {id:'crowded',topic:'利好兑现',mistake:'事后倒推预期',
    claim:'“价格回落就证明公告让市场失望。”哪项能反驳？',
    options:['结果超过事前共识，但多头拥挤且此前已大涨','评论区有人表示失望','过去另一场公告后也曾下跌'],answer:0,
    why:'先核实事前共识与实际值，再查仓位变化。价格下跌本身无法区分利好兑现与意外利空。'},
  {id:'wld',topic:'WLD · 止损',mistake:'用结果倒推理由',
    claim:'看到作者自述止损后，哪项证据最能反驳“这笔交易没有退出计划”？',
    options:['事后发布的止损感想','入场前带时间的失效条件及对应退出记录','之后价格继续下跌'],answer:1},
  {id:'dym',topic:'DYM · 工具',mistake:'混淆交易品种',
    claim:'有人把原帖所说的买入登记为合约多单。哪项最能指出归类错误？',
    options:['原帖明确描述合约上线前的现货买入','后来合约交易量上升','作者看好这个标的'],answer:0},
  {id:'btc',topic:'BTC · 挂单',mistake:'把提醒当成交',
    claim:'有人把价格提醒当作挂单全部成交的证明。哪项可以直接推翻这条记录？',
    options:['行情曾触及挂单价','同一订单的最终回报为部分成交后撤销','应用发出了价格提醒'],answer:1}
]

export const drillKey='tidal.study.drills.v1'
export function readDrills(raw) {
  if(raw===null)return {}
  if(typeof raw!=='string'||raw.length>4096)throw Error('invalid study progress')
  const data=JSON.parse(raw)
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('invalid study progress')
  const stats={}
  for(const {id} of drills){
    if(!Object.hasOwn(data,id))continue
    const row=data[id]
    if(!row||!Number.isSafeInteger(row.attempts)||row.attempts<=0||row.attempts>1e9||
       !Number.isSafeInteger(row.missed)||row.missed<0||row.missed>row.attempts||
       typeof row.retry!=='boolean'||(row.retry?row.missed===0:row.missed===row.attempts))
      throw Error('invalid study progress')
    stats[id]={attempts:row.attempts,missed:row.missed,retry:row.retry}
  }
  return stats
}
export function gradeDrill(stats,id,choice) {
  const q=drills.find(item=>item.id===id)
  if(!q||!Number.isInteger(choice)||choice<0||choice>=q.options.length)throw Error('invalid response')
  const old=stats[id],retry=choice!==q.answer
  return {...stats,[id]:{attempts:(old?.attempts??0)+1,missed:(old?.missed??0)+Number(retry),retry}}
}
export function reviewOrder(stats,except){
  const priority=id=>stats[id]?.retry?0:!stats[id]?1:2
  return drills.filter(q=>q.id!==except).sort((a,b)=>priority(a.id)-priority(b.id)||
    (stats[a.id]?.attempts??0)-(stats[b.id]?.attempts??0))
}
