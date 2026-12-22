// Point-in-time BEA releases. Percentages below are the printed values,
// including real spending rounded to one decimal in the BEA summary table.
// "previous" is the preceding month's column in THIS release. That table
// does not restate the preceding year's inflation rates.
const base='https://www.bea.gov/news/2026/'
const advance=q=>'gdp-advance-estimate-'+q+'-quarter-2026'
const second=q=>'gdp-second-estimate-and-corporate-profits-'+q+'-quarter-2026'
const third=q=>'gdp-third-estimate-industries-corporate-profits-state-gdp-and-state-personal-income-'+q

// Keep IDs already issued by feeds/calendar_feed.py (FIRST). Older
// releases predate the automatic feed and have their own archive IDs.
export function archiveReleaseId(topic,iso) {
  const date=iso.slice(0,10)
  return (date>='2026-12-13' ? 'auto-' : 'bea-')+topic+'-'+date
}

function pce(period,month,mom,coreMom,yoy,coreYoy,realSpending,previous) {
  return {period,version:'月度首发',url:base+'personal-income-and-outlays-'+month+'-2026',
    values:{mom,coreMom,yoy,coreYoy,realSpending},previous}
}

function gdp(period,version,slug,realGdp) {
  return {period,version,url:base+slug,values:{realGdp}}
}

// Survey dates have no reliable time of publication. Use the Consensus
// columns, never BNS estimates, "Latest" or nominal personal spending.
// TD's June and July tables cover fewer PCE measures than Scotiabank.
function survey(date,page,consensus,realSpending) {
  const stamp=date.replaceAll('-','')
  const td={source:'TD Economics 周报 · 共识栏',date,
    url:'https://economics.td.com/domains/economics.td.com/documents/reports/bottom-line/USBottomLine_'+stamp+'.pdf#page=4'}
  const source=page ? {source:'Scotiabank 周报 · 共识栏',date,
    url:'https://www.scotiabank.com/content/dam/scotiabank/sub-brands/scotiabank-economics/english/documents/the-global-week-ahead/globalweekahead'+stamp+'.pdf#page='+page} : td
  return {date,source,spendingSource:td,values:{...consensus,realSpending}}
}

// May 28 is only a baseline. December 23 has a schedule and dated survey,
// but no official result here. Each vintage is kept separate.
export const batches=[
  {iso:'2026-05-28T12:30Z',baseline:true,
    pce:pce('2026-04','april',0.4,0.2,3.8,3.3,0.1),
    gdp:gdp('2026-Q1','第二次估算',second('1st'),1.6)},
  {iso:'2026-06-25T12:30Z',
    pce:pce('2026-05','may',0.4,0.3,4.1,3.4,0.3,{mom:0.4,coreMom:0.3,realSpending:0.0}),
    gdp:gdp('2026-Q1','第三次估算',third('1st'),2.1),
    survey:survey('2026-06-19',null,{yoy:4.1,coreYoy:3.4,realGdp:1.7},0.3)},
  {iso:'2026-07-30T12:30Z',
    pce:pce('2026-06','june',-0.1,0.1,3.7,3.3,0.4,{mom:0.5,coreMom:0.3,realSpending:0.4}),
    gdp:gdp('2026-Q2','初值',advance('2nd'),1.5),
    survey:survey('2026-07-24',null,{realGdp:2.3},0.2)},
  {iso:'2026-08-26T12:30Z',
    pce:pce('2026-07','july',0.2,0.2,3.7,3.3,0.0,{mom:-0.1,coreMom:0.1,realSpending:0.4}),
    gdp:gdp('2026-Q2','第二次估算',second('2nd'),1.5),
    survey:survey('2026-08-21',10,{mom:0.1,coreMom:0.2,yoy:3.6,coreYoy:3.3,realGdp:1.5},0.0)},
  {iso:'2026-09-30T12:30Z',
    pce:pce('2026-08','august',0.3,0.2,3.4,3.0,0.6,{mom:0.1,coreMom:0.1,realSpending:0.1}),
    gdp:gdp('2026-Q2','第三次估算',third('2nd'),2.2),
    survey:survey('2026-09-25',9,{mom:0.4,coreMom:0.3,yoy:3.7,coreYoy:3.3,realGdp:1.5},0.6)},
  {iso:'2026-10-29T12:30Z',
    pce:pce('2026-09','september',0.5,0.3,3.6,3.1,0.0,{mom:0.3,coreMom:0.3,realSpending:0.5}),
    gdp:gdp('2026-Q3','初值',advance('3rd'),3.4),
    survey:survey('2026-10-23',15,{mom:0.5,coreMom:0.3,yoy:3.6,coreYoy:3.1,realGdp:3.0},0.1)},
  {iso:'2026-11-25T13:30Z',
    pce:pce('2026-10','october',0.3,0.3,3.8,3.3,0.0,{mom:0.5,coreMom:0.3,realSpending:0.1}),
    gdp:gdp('2026-Q3','第二次估算',second('3rd'),4.3),
    survey:survey('2026-11-20',10,{mom:0.3,coreMom:0.3,yoy:3.8,coreYoy:3.2,realGdp:3.5},0.0)},
  {iso:'2026-12-23T13:30Z',
    pce:{period:'2026-11',version:'月度首发'},
    gdp:{period:'2026-Q3',version:'第三次估算'},
    survey:survey('2026-12-18',9,{mom:0.0,coreMom:0.2,yoy:3.7,coreYoy:3.3,realGdp:4.3})}
]
