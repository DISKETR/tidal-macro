// Only a whole, attributable statement can carry a direction. Qualifiers,
// extra clauses and different subjects must not inherit a keyword's polarity.
const product='(?:h200|h100|h20|b200|gb200|gb300|blackwell|vera rubin|rubin)'
const chips="nvidia(?:'s)? (?:"+product+' )?(?:ai )?(?:chips?|gpus?|processors?|accelerators?)'
const buyer='(?:meta|microsoft|amazon|aws|google|oracle|openai|coreweave|xai|spacex)'
const supplier='(?:tsmc|micron|sk hynix|samsung)'
const part='(?:hbm(?:[34]e?)?|cowos|advanced packaging|chip)'
const regulator='(?:us|bis|commerce department|us commerce department|washington|china|beijing)'
const guidance='(?:its )?(?:quarterly |annual |q[1-4] |full-year |next-quarter )?(?:revenue |sales |earnings )?(?:guidance|outlook|forecast)'
const metric='(?:quarterly |q[1-4] )?(?:earnings|revenue|sales|eps|profit|earnings per share)'
const contract='(?:a |an )?(?:new |major |multiyear |multi-year |ai |gpu |chip |supply |data center |[$][1-9][0-9]*(?:[.][0-9]+)? (?:billion |million )){0,4}(?:orders?|contracts?|deals?)'
const rules=[]
function rule(category,topic,direction,reason,pattern) {
  rules.push({category,topic,direction,reason,pattern:new RegExp('^(?:'+pattern+')$')})
}

rule('earnings','guidance',1,'公司上调指引，经营预期改善。','nvidia (?:raises|raised|lifts|boosts|hikes) '+guidance)
rule('earnings','guidance',-1,'公司下调指引，经营预期转弱。','nvidia (?:cuts|cut|lowers|lowered|slashes|trims|reduces) '+guidance)
for (const [verb,direction,reason] of [
  ['beats?',1,'英伟达公布的业绩超过预期。'],
  ['misses|missed',-1,'英伟达公布的业绩低于预期。']
]) {
  rule('earnings','results',direction,reason,
    "(?:nvidia(?:'s)? "+metric+" (?:"+verb+") (?:wall street |analyst )?|nvidia (?:"+verb+") "+metric+" )(?:expectations|estimates|forecasts)")
}
rule('earnings','results',1,'英伟达营收同比增加，业务规模扩大。',
  "nvidia(?:'s)? (?:quarterly )?revenue (?:rises|grows|jumps|increases|up) [1-9][0-9]*% (?:year over year|yoy|from a year ago)")
rule('earnings','results',-1,'英伟达营收同比减少，业务规模收缩。',
  "nvidia(?:'s)? (?:quarterly )?revenue (?:falls|drops|declines|decreases|down) [1-9][0-9]*% (?:year over year|yoy|from a year ago)")
rule('earnings','results',1,'公司披露收入或盈利创纪录，经营表现改善。',
  'nvidia (?:reports|posts|announces) record '+metric)
rule('company','orders',1,'公司取得新订单或合同，后续业务获得支撑。',
  'nvidia (?:wins|won|secures|lands|signs) '+contract+'(?: (?:from|with) '+buyer+')?')
rule('company','orders',-1,'公司失去订单或合同，未来收入面临压力。',
  'nvidia (?:loses|lost) '+contract+'(?: (?:from|with) '+buyer+')?')
rule('company','shipping',1,'产品开始交付，有助于订单转化为收入。',
  'nvidia (?:begins|starts) shipping '+product+'(?: (?:ai )?(?:chips|gpus|systems))?')
rule('company','shipping',-1,'产品交付延后，相关收入可能推迟。',
  'nvidia (?:delays|halts|suspends) '+product+'(?: (?:chip|gpu))? (?:deliveries|shipments|production|rollout)')

const target='(?:'+chips+"|nvidia(?:'s)? "+product+')(?: (?:exports|sales|shipments))?(?: (?:to|in) china)?'
rule('policy','exports',1,'出口许可获批或限制放宽，有助于恢复相关市场供货。',
  regulator+' (?:approves|allows|clears|authorizes|permits|licenses|lifts (?:the )?ban on|eases (?:export )?(?:restrictions|curbs|controls) on) (?:exports of |sales of |export licenses? for )?'+target)
rule('policy','exports',-1,'芯片出口或销售受限，相关市场的交付面临阻力。',
  regulator+' (?:bans|blocks|restricts|halts|denies export licenses? for|(?:imposes|tightens|expands) (?:new )?(?:export )?(?:restrictions|curbs|controls|ban) on) (?:exports of |sales of )?'+target)
rule('policy','exports',1,'英伟达取得出口许可，具备向目标市场交付的条件。',
  'nvidia (?:gets|receives|secures|obtains|wins) (?:a |an )?(?:us )?export licenses?(?: to (?:ship|sell|export) '+product+'(?: chips)? to china)?')
rule('policy','antitrust',-1,'监管机构启动反垄断调查，公司面临合规风险，尚无处罚结论。',
  '(?:'+regulator+'|eu|doj|ftc) (?:opens|launches|starts) (?:an )?antitrust (?:probe|investigation) into nvidia')

const quantity='(?:[1-9][0-9]*(?:,[0-9]{3})* |more |additional )?'
rule('supply','deployment',1,'下游客户采购或部署英伟达芯片，表明产品有实际需求。',
  buyer+' (?:orders|buys|purchases|deploys|installs|adopts) '+quantity+chips)
rule('supply','deployment',-1,'客户削减采购，英伟达产品需求承压。',
  buyer+' (?:cancels|cuts|reduces|slashes|halts) (?:its )?(?:orders for '+chips+'|nvidia (?:gpu|chip) orders)')
rule('supply','capacity',1,'供应商扩大对英伟达的供给，有助于缓解交付瓶颈。',
  supplier+' (?:expands|increases|boosts|doubles|ramps up|starts|begins) '+part+' (?:production|capacity|shipments|supply|deliveries) (?:for|to) nvidia')
rule('supply','capacity',-1,'供应商缩减或延迟供货，可能拖慢英伟达交付。',
  supplier+' (?:halts|cuts|delays|suspends|reduces) '+part+' (?:production|capacity|shipments|supply|deliveries) (?:for|to) nvidia')

// Credit agencies act on issuer risk. A stock rating, unexplained downgrade,
// outlook change or analyst comment is not evidence of a credit action.
const agency="(?:s&p(?: global ratings)?|moody's(?: ratings)?|fitch(?: ratings)?)"
const issuer="nvidia(?:'s)? (?:issuer |long-term issuer )?credit rating"
const creditCause="(?: (?:on|amid) (?:senior management 'failure'|governance concerns|potential export violations)(?:, export scrutiny| and lack of executive oversight)?)?"
const creditCut=new RegExp('^(?:'+agency+' (?:cuts|lowers|downgrades) '+issuer+
  '|'+issuer+' (?:cut|lowered|downgraded) by '+agency+
  '|'+agency+' downgrades nvidia by one notch)'+creditCause+'$')
const creditRaise=new RegExp('^(?:'+agency+' (?:raises|upgrades|lifts) '+issuer+
  '|'+issuer+' (?:raised|upgraded) by '+agency+')$')

const chamber='(?:us )?(?:senate|house|congress)'
const link='(?:amid|after|in (?:the )?(?:wake|aftermath) of) nvidia (?:scandal|hearings|investigations)'
const limit='(?:bills? (?:to restrict|restricting) nvidia (?:ai )?chip exports|(?:ai |ai chip )?export control bills? (?:targeting|restricting) nvidia|(?:ai chip curbs|ai (?:chip )?export control bills?|bills? to tighten ai export controls) '+link+')'
const passed=new RegExp('^(?:'+chamber+' (?:passes|approves) '+limit+'(?:, sends to (?:house|senate))?'+
  '|'+chamber+' votes [1-9][0-9]*-0 to restrict (?:nvidia (?:ai )?chip exports|chip exports '+link+')'+
  '|ai chip curbs passed by '+chamber+' '+link+')$')
const vetoed=new RegExp('^(?:(?:us )?(?:president|trump|white house) vetoes|'+chamber+' rejects) '+limit+'$')

function newsAction(text) {
  if (creditCut.test(text)) return {category:'company',topic:'credit',direction:-1,
    reason:'发行人信用评级下调，可能推高融资成本。信评衡量偿债风险，不能据此推断盈利下滑。'}
  if (creditRaise.test(text)) return {category:'company',topic:'credit',direction:1,
    reason:'发行人信用评级上调，有助于改善融资条件。信评衡量偿债风险，不能据此推断盈利增长。'}
  if (passed.test(text)) return {category:'policy',topic:'legislation',direction:-1,
    reason:'出口限制通过表决，英伟达芯片对外供货受限的风险上升。尚不能据此认定限制已生效。'}
  if (vetoed.test(text)) return {category:'policy',topic:'legislation',direction:1,
    reason:'新增芯片出口限制遭否决，供货受限风险降低。已有管制仍需另行核对。'}
  return null
}

function pending(category,topic,reason) {
  return {category,topic,direction:0,reason}
}

// A headline can describe adoption, credit terms or a negotiation without
// establishing a new sale. Keep those mechanisms separate from booked orders.
const customer='^(?:watch |exclusive: )?(?:'+buyer+'|anthropic|cloud (?:firm|provider|customer)) '
const potentialOrder=new RegExp(customer+'(?:to buy|to order|plans to buy|to deploy) (?:[$0-9,.]+ (?:billion |million )?(?:in )?)?'+chips+'(?: |$)')
const amount='[$][0-9.,]+ (?:million|billion)'
const financing=new RegExp(customer+'(?:(?:in talks for |seeks |secures |negotiates )?(?:'+amount+
  ' )?(?:financing|loan|funding)|seeks? '+amount+') (?:to buy|to purchase|for) '+chips+'\\b')
const adoption=new RegExp('(?:trained on|trained using|runs on|powered by) (?:'+chips+'|nvidia, [a-z]+ chips)\\b')
function commercialContext(text) {
  if (/^nvidia (?:offers|gives|allows|grants)\b/.test(text)&&/\b(?:(?:year|months?|days?) to pay|pay later|deferred payments?|payment extensions?)\b/.test(text)&&/\b(?:chips?|gpus?)\b/.test(text))
    return pending('company','receivables','允许延期付款或能促成采购，也可能延长回款周期，需核对账期和金额。')
  if (/^nvidia (?:provided|provides|offers|funds)\b.*\b(?:equipment|vendor|customer) financing\b/.test(text))
    return pending('company','equipment','设备融资可能带来回款风险，需确认出资方和还款责任。')
  if (/^nvidia (?:proposes|offers|changes)\b.*\brevenue[- ]sharing\b/.test(text))
    return pending('company','terms','分成条款可能改变云业务收入，需确认客户是否接受。')
  if (adoption.test(text))
    return pending('supply','usage','报道提到英伟达芯片用于训练或运行，不能据此确认新增采购。')
  if (financing.test(text)||/^nvidia nears\b.*\bchip sale\b.*\bfinancing\b/.test(text))
    return pending('supply','financing','客户融资若落实可支持采购，款项和订单均待确认。')
  if (potentialOrder.test(text))
    return pending('supply','deployment','潜在采购若落实可支撑芯片需求，订单与交付仍待核实。')
  return null
}

function context(text) {
  if (/\bnvidia (?:reportedly )?(?:halts?|pauses?|suspends?) (?:china (?:shipments|exports|deliveries)|(?:chip |gpu )?(?:shipments|exports|deliveries) to china)\b/.test(text))
    return pending('company','shipment','若暂停对华出货，收入可能推迟，涉及型号和期限待核。')
  if (/\b(?:to charge|to penalise|to penalize|criminal charges|alleged nvidia smuggler)\b/.test(text)&&
      !/(?:charge|penali[sz]e) nvidia\b|nvidia faces/.test(text))
    return pending('policy','enforcement','第三方违规调查可能拖慢渠道交付，尚不能认定英伟达违规。')
  if (/\b(?:compliance (?:shortcuts|failures?|investigations?)|probes? nvidia|investigates? nvidia|nvidia board to testify|prevent chip smuggling|police their customers)\b/.test(text))
    return pending('company','compliance','合规审查可能增加核查成本，管理层责任和整改范围待确认。')
  if (/\b(?:succession plan|board reinstates|appoints|interim team|boardroom changes)\b/.test(text))
    return pending('company','management','管理层安排可能影响业务连续性，需核对实际职责变化。')
  if (/\b(?:scrutiny|review)\b/.test(text)&&/\b(?:deal|acquisition)\b/.test(text))
    return pending('policy','merger','收购审查可能延后交易，尚需核对审批进展。')
  const lead=commercialContext(text)
  if (lead) return lead
  if (/\b(?:tsmc|asml|micron|sk hynix|foxconn|hon hai)\b/.test(text)&&/\b(?:export controls|shortage|theft|sold|supply)\b/.test(text))
    return pending('supply','production','上游供货若受阻可能影响交付，需核实英伟达实际获配数量。')
  if (/\b(?:exports?|chip curbs|ai chip)\b/.test(text)&&/\b(?:bills?|congress|senate|legislation|votes?)\b/.test(text))
    return pending('policy','legislation','出口限制可能影响供货，适用型号和生效日待核。')
  if (/\b(?:antitrust|regulators?|sanctions?)\b/.test(text))
    return pending('policy','review','监管进展可能增加合规成本，需核对调查对象和处理结果。')
  if (/\b(?:exports?|tariffs?|license|licensing|ban|bans|restrictions)\b/.test(text))
    return pending('policy','review','许可条件若收紧，相关交付可能推迟，实际适用范围待核。')
  if (/\b(?:earnings|guidance|revenue|outlook|eps|financial results|profits?)\b/.test(text))
    return pending('earnings','disclosure','尚需核对英伟达实际业绩、比较基准与管理层指引。')
  if (/\b(?:hbm[34]?e?|cowos|tsmc|micron|sk hynix|supply chain)\b/.test(text))
    return pending('supply','production','尚需确认英伟达实际获配的产能或供货变化。')
  if (/\b(?:orders?|contracts?|partnership|shipments?|deliveries|launches|deploys|production)\b/.test(text))
    return pending('company','business','合同、交付或业务影响仍需核实。')
  return null
}

function reportedResults(title,facts) {
  const {revenueM,yoyPct,outlookM}=facts||{}
  if (!Number.isInteger(revenueM)||revenueM<1||revenueM>10000000||
    !Number.isInteger(yoyPct)||yoyPct< -100||yoyPct>10000||
    (outlookM!==undefined&&(!Number.isInteger(outlookM)||outlookM<1||outlookM>10000000))) return context(title.toLowerCase())
  const change=yoyPct>0?'增长'+yoyPct+'%':yoyPct<0?'下降'+(-yoyPct)+'%':'持平'
  const outlook=outlookM?'下季营收指引中点为 '+outlookM/100+' 亿美元。':''
  return {category:'earnings',topic:'results',direction:Math.sign(yoyPct),
    reason:'本季营收 '+revenueM/100+' 亿美元，同比'+change+'。'+outlook+'同比变化不能说明是否符合市场预期。'}
}

export function classifyNvda(item) {
  if (typeof item?.title!=='string'||item.title.length>500) return null
  const {source,title,facts}=item
  if (source==='nvidia' && /^NVIDIA Announces Financial Results for (?:(?:First|Second|Third|Fourth) Quarter|Fourth Quarter and) Fiscal 20[0-9]{2}$/.test(title)) {
    return reportedResults(title,facts)
  }
  const publisher=/ - (?:Reuters|Bloomberg\.com|CNBC|WSJ|Financial Times|AP News|Yahoo Finance|Tom's Hardware)$/
  if (source==='wire'&&!publisher.test(title)) return null
  const headline=source==='wire'?title.replace(publisher,''):title
  const text=headline.toLowerCase().replace(/[’‘]/g,"'").replace(/\bu\.s\.?/g,'us')
    .replace(/\bnvidia (?:corporation |corp\.? )?\((?:nasdaq: *)?nvda\)|\bnvda\b/g,'nvidia')
    .replace(/\s+/g,' ').trim().replace(/\.$/,'')
  if (source==='media'||source==='wire') {
    // Rolling coverage can append a later handoff to the executive to a
    // headline that retains the earlier publication time of a chamber vote.
    if (/\b(?:passes|approves|passed)\b.*\b(?:sending|sends|sent|heads?)\b.*\b(?:trump|president|white house)\b/.test(text)) return null
    const action=newsAction(text)
    if (action) return action
  }
  if (/\b(?:stocks?|shares?|price|ratings?|downgrade[sd]?|valuation|investors?|etfs?|options?|dividend|rival|competitor|nvidia-backed)\b/.test(text)) return null
  if (/\b(?:recap|rewind|previously|last (?:year|week|month)|ago|commentary|opinion|deserves?|should|could be|what .*will mean)\b/.test(text)) return null
  if (/\b(?:denies|denied|not|never|refuse[sd]?|reject(?:s|ed)?|decline[sd]?|no|false|isn't|won't|didn't|can't|cannot)\b/.test(text)) return null
  if ((source==='wire'||source==='media')&&/\bai chips?\b/.test(text)&&
      /\b(?:curbs|restricting|restrictions|export control)\b/.test(text)&&
      /\b(?:to sign|must sign|whether .*sign|veto or|awaits?.*call|awaiting .*signature)\b/.test(text))
    return pending('policy','signature','芯片出口法案的签署或否决尚待确认。若限制生效，相关交付可能受阻。')
  if (!/\bnvidia\b/.test(text)) {
    if (source==='micron'||source==='sk') {
      if (/\b(?:hbm[34]?e?|high[- ]bandwidth memory|advanced packaging)\b/.test(text))
        return pending('supply','supplier','高带宽内存或封装产能影响芯片供应，量产和分配待核。')
      if (/\breports (?:record )?results\b/.test(text))
        return pending('supply','supplier-results','供应商财报反映上游经营状况，无法推算英伟达订单。')
    }
    if (source==='wire'&&/\bai chips?\b/.test(text)&&/\b(?:export|curbs|bill|controls)\b/.test(text))
      return pending('policy','legislation','芯片出口政策动向尚未明确英伟达受限范围和生效条件。')
    if (source==='policy'&&/\b(?:ai chips?|advanced computing|semiconductors?)\b/.test(text))
      return pending('policy','review','监管文件未明确英伟达的适用范围和生效条件。')
    return null
  }

  const direct=rules.find(r=>r.pattern.test(text))
  if (direct && (source!=='policy'||direct.category==='policy')) {
    const {category,topic,direction,reason}=direct
    return {category,topic,direction,reason}
  }
  // A mixed headline is a single piece of evidence. Preserve both mechanisms
  // without letting either side independently vote in the daily aggregation.
  const clauses=text.split(/,? (?:but|while|and) |[,;] /)
  if (clauses.length===2) {
    const [a,b]=clauses.map((s,i)=>rules.find(r=>r.pattern.test(s) ||
      (i===1 && text.startsWith('nvidia ') && r.pattern.test('nvidia '+s))))
    if (a&&b&&a.direction!==b.direction)
      return pending(a.category,'mixed',a.reason+b.reason+'两项影响相反。')
  }
  return context(text)
}
