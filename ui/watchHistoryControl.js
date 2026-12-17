// UTC ordering remains exact at the backend's six fractional digits.
export function utcKey(x){
 const m=typeof x==='string'&&/^(\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?Z$/.exec(x)
 if(!m||!Number.isFinite(Date.parse(x))||new Date(Date.parse(x)).toISOString().slice(0,19)!==m[1])return null
 return m[1]+'.'+(m[2]||'').padEnd(6,'0')+'Z'
}
const dayOK=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&utcKey(d+'T00:00:00Z')!==null
const ny=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'})
const nyDay=x=>dayOK(x)?x:Number.isFinite(Date.parse(x))?ny.format(Date.parse(x)):null
export function recordHistory(old,m,allowed){
 const at=utcKey(m?.historyIntegrityAt),d=m?.affectedTradingDate
 if(m?.type!=='history-invalidate'||m.source!=='alpaca'||m.feed!=='iex'||m.sessionFilter!=='regular'||!allowed.has(m.symbol)||!dayOK(d)||!at)return old
 const seen=old[m.symbol]||{};if(seen[d]>=at)return old
 return {...old,[m.symbol]:{...seen,[d]:at}}
}
export function historyDays(h,signals){
 if(!h||h.source!=='alpaca'||h.feed!=='iex'||(h.sessionFilter&&!['regular','provider_bar'].includes(h.sessionFilter)))return []
 let a,b
 if(h.range==='1D'&&dayOK(h.tradingDate))a=b=h.tradingDate
 else {a=nyDay(h.requestedStart);b=dayOK(h.requestedEnd)?h.requestedEnd:nyDay(Number.isFinite(Date.parse(h.requestedEnd))?new Date(Date.parse(h.requestedEnd)-1).toISOString():null)}
 if(!a||!b||a>b)return []
 return Object.entries(signals||{}).filter(([d,t])=>dayOK(d)&&t&&d>=a&&d<=b).sort(([x],[y])=>x.localeCompare(y))
}
function bucket(d,tf){
 if(!dayOK(d))return null
 if(tf==='1Month')return d.slice(0,7)
 if(tf==='1Week'){const t=Date.parse(d+'T00:00:00Z');const weekday=new Date(t).getUTCDay();return new Date(t-((weekday+6)%7)*86400000).toISOString().slice(0,10)}
 return d
}
export function guardedHistory(h,signals){
 if(!h)return null
 const known=h.source==='alpaca'&&h.feed==='iex'
 if(!known)return h
 const matching=historyDays(h,signals),declared=h.historyAffectedTradingDates
 const anchor=utcKey(h.historyIntegrityAt),asOf=utcKey(h.asOf)
 const historyPending=h.historyIntegrityPending===true
 const explicit=Array.isArray(h.historyPendingTradingDates)?h.historyPendingTradingDates.filter(dayOK):null
 const knownIntegrityError=['history_trade_reverification_pending','history_original_minute_unverified'].includes(h.refreshError)
 const end=utcKey(h.requestedEnd),through=utcKey(h.fetchedThrough),start=utcKey(h.requestedStart)
 const fullBounds=!h.requestedEnd||!!(end&&through&&through>=end)
 const stale1D=h.range==='1D'&&h.coverageStatus==='stale_calendar'
 const inOwnWindow=!stale1D||dayOK(h.tradingDate)&&start&&end&&start<end&&nyDay(h.requestedStart)===h.tradingDate&&
   nyDay(new Date(Date.parse(h.requestedEnd)-1).toISOString())===h.tradingDate&&Array.isArray(h.bars)&&h.bars.every(b=>{
     const bt=utcKey(b.time);return bt&&bt>=start&&bt<end&&nyDay(b.time)===h.tradingDate
   })
 if(!inOwnWindow)return {...h,bars:[],displayUnverifiedCalendarWindow:true}
 // A failed calendar request is not a new canceled trade. Only the previously
 // post-close-verified, fully covered original session can retain its cached bars.
 const oldCalendarProof=stale1D&&h.isCached===true&&h.isPartial===true&&h.refreshError==='calendar_failed'&&
   h.sessionFilter==='regular'&&h.timeframe==='1Min'&&h.postCloseReconciled===true&&h.historyIntegrityPending===false&&
   explicit?.length===0&&fullBounds

 const reliable=!!anchor&&!!asOf&&fullBounds&&(oldCalendarProof||(['provider','cached'].includes(h.coverageStatus)&&
   ((h.historyIntegrityPending===false&&h.isPartial===false&&!h.refreshError)||
    (historyPending&&explicit?.length&&knownIntegrityError))))
 const confirmed=(d,t)=>reliable&&anchor>=t&&asOf>t&&Array.isArray(declared)&&declared.includes(d)&&!explicit?.includes(d)
 const unresolved=matching.filter(([d,t])=>!confirmed(d,t)).map(([d])=>d)
 const pending=historyPending?(explicit?.length?explicit:Array.isArray(declared)?declared.filter(dayOK):[]):[]
 const days=[...new Set([...unresolved,...pending])]
 if(!historyPending&&!days.length){
   if(reliable&&Array.isArray(declared))return {...h,displayVerifiedDays:declared.filter(dayOK),displayVerifiedAsOf:h.asOf}
   return h
 }
 const tf=h.timeframe,canFilter=days.length&&['1Min','5Min','1Day','1Week','1Month'].includes(tf)
 const bad=new Set(days.map(d=>bucket(d,tf)))
 // Without an authoritative date/frame we cannot identify a safe partial series.
 const bars=canFilter?(h.bars||[]).filter(b=>{const d=nyDay(b.time);return d&&!bad.has(bucket(d,tf))}):[]
 return {...h,bars,historyIntegrityPending:true,displayMaskedDays:days,displayMaskAll:!canFilter}
}
