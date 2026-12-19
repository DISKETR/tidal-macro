// Public directory requested in this exact order. No prices, accounts,
// browser storage, live connections or holdings belong to this feature.
export const STOCK_CODES=Object.freeze([
  'AAPL','SPCX','MU','GOOG','INTC','SNDK','COHR','TSM','NVDA','000660.KS',
  'SKHY','NOK','AMZN','PLTR','AMD','ASTS','CRCL','ORCL','SOXL','RAM',
  'SMCI','FRVO','TEM','TSLA','MRVL','AVGO','META','CRWV','ANT','MSTR',
])

// Only reviewed issuer, exchange, fund manager or regulator references.
// Missing details are deliberately not inferred from the ticker suffix.
const verified=Object.freeze({
  "AAPL":["苹果（Apple Inc.）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/aapl-20260926.htm"],
  "SPCX":["Space Exploration Technologies Corp.（SpaceX）","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1181412/000162828026077534/spcx-20261207.htm"],
  "MU":["美光科技（Micron Technology, Inc.）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/723125/000072312526000042/mu-20261217.htm"],
  "GOOG":["Alphabet Inc.","美国 · Nasdaq","C 类资本股","https://www.sec.gov/Archives/edgar/data/1652044/000165204426000018/goog-20251231.htm"],
  "INTC":["英特尔（Intel Corporation）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/50863/000005086326000191/intc-20260926.htm"],
  "SNDK":["闪迪（Sandisk Corporation）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/2023554/000162828026068601/sndk-20261002.htm"],
  "COHR":["Coherent Corp.","美国 · NYSE","普通股","https://www.sec.gov/Archives/edgar/data/820318/000119312526489658/d196243d8k.htm"],
  "TSM":["台积电（Taiwan Semiconductor Manufacturing Company Limited）","美国 · NYSE","美国存托股票（ADS）","https://investor.tsmc.com/english/fundamentals"],
  "NVDA":["英伟达（NVIDIA Corporation）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/1045810/000104581026000101/nvda-20261025.htm"],
  "000660.KS":["SK 海力士（SK hynix Inc.，交易所代码 000660）","韩国 · KRX / KOSPI","普通股","https://www.skhynix.com/ir/UI-FR-IR03/"],
  "SKHY":["SK 海力士（SK hynix Inc.）","美国 · Nasdaq","美国存托股票（ADS）","https://www.sec.gov/Archives/edgar/data/2120882/000119312526299963/d32785d424b4.htm"],
  "NOK":["诺基亚（Nokia Corporation）","美国 · NYSE","美国存托股票（ADS）","https://www.sec.gov/Archives/edgar/data/924613/000162828026015034/nok-20251231.htm"],
  "AMZN":["亚马逊（Amazon.com, Inc.）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/1018724/000101872426000040/amzn-20260930.htm"],
  "PLTR":["Palantir Technologies Inc.","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1321655/000132165526000048/pltr-20260930.htm"],
  "AMD":["超威半导体（Advanced Micro Devices, Inc.）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/2488/000000248826000191/amd-20260926.htm"],
  "ASTS":["AST SpaceMobile, Inc.","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1780312/000119312526453759/asts-20260930.htm"],
  "CRCL":["Circle Internet Group, Inc.","美国 · NYSE","A 类普通股","https://www.sec.gov/Archives/edgar/data/1876042/000187604226000311/crcl-20260930.htm"],
  "ORCL":["甲骨文（Oracle Corporation）","美国 · NYSE","普通股","https://www.sec.gov/Archives/edgar/data/1341439/000119312526497485/orcl-20261130.htm"],
  "SOXL":["Direxion Daily Semiconductor Bull 3X ETF","美国 · NYSE Arca","ETF · 3 倍日目标","https://www.direxion.com/product/daily-semiconductor-bull-bear-3x-etfs"],
  "RAM":["Roundhill T-REX 2X Long DRAM Daily Target ETF","美国 · Cboe BZX","ETF · 2 倍日目标","https://www.roundhillinvestments.com/etf/ram/"],
  "SMCI":["超微电脑（Super Micro Computer, Inc.）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/1375365/000137536526000027/smci-20260930.htm"],
  "FRVO":["Fervo Energy Company","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1853868/000162828026072482/frvo-20260930.htm"],
  "TEM":["Tempus AI, Inc.","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1717115/000119312526442624/tem-20260930.htm"],
  "TSLA":["特斯拉（Tesla, Inc.）","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/1318605/000162828026003952/tsla-20251231.htm"],
  "MRVL":["Marvell Technology, Inc.","美国 · Nasdaq","普通股","https://www.sec.gov/Archives/edgar/data/1835632/000183563226000034/mrvl-20261031.htm"],
  "AVGO":["博通（Broadcom Inc.）","美国 · Nasdaq","普通股","https://investors.broadcom.com/company-information/faqs"],
  "META":["Meta Platforms, Inc.","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1326801/000162828026066773/meta-20260930.htm"],
  "CRWV":["CoreWeave, Inc.","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1769628/000176962826000465/crwv-20260930.htm"],
  "ANT":["Anthropic, PBC","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/2130357/000162828026075973/ant-20261119.htm"],
  "MSTR":["Strategy Inc.（原 MicroStrategy）","美国 · Nasdaq","A 类普通股","https://www.sec.gov/Archives/edgar/data/1050446/000105044626000060/mstr-20260930.htm"],
})
const sourceHosts=new Set(['www.sec.gov','investor.tsmc.com','www.skhynix.com',
  'www.direxion.com','www.roundhillinvestments.com','investors.broadcom.com'])

export function officialStockURL(raw){
  if(typeof raw!=='string'||raw.length>320||/\s/.test(raw))return null
  try{
    const u=new URL(raw)
    return u.protocol==='https:'&&sourceHosts.has(u.hostname)&&!u.port&&!u.username&&!u.password&&
      !u.search&&!u.hash&&u.href===raw?raw:null
  }catch{return null}
}

export const STOCK_DIRECTORY=Object.freeze(STOCK_CODES.map(symbol=>{
  const item=Object.hasOwn(verified,symbol)?verified[symbol]:null
  return Object.freeze(item
    ? {symbol,name:item[0],market:item[1],type:item[2],url:officialStockURL(item[3])}
    : {symbol,name:null,market:null,type:null,url:null})
}))

export function stockDirectoryRecord(symbol){
  return typeof symbol==='string'?STOCK_DIRECTORY.find(row=>row.symbol===symbol)||null:null
}
export function stockDirectoryAnchor(symbol){
  return stockDirectoryRecord(symbol)?'public-stock-directory:'+symbol:null
}

// Display aliases do not replace the verified issuer names or stock codes.
const aliases={
  SPCX:'SpaceX',GOOG:'Alphabet',COHR:'Coherent',PLTR:'Palantir',ASTS:'AST',CRCL:'Circle',
  SOXL:'半导体 3×',RAM:'DRAM 2×',FRVO:'Fervo',TEM:'Tempus AI',MRVL:'Marvell',
  META:'Meta',CRWV:'CoreWeave',ANT:'Anthropic',MSTR:'Strategy'
}
export function stockShortName(row){
  return aliases[row.symbol]||row.name?.split('（')[0]||row.market||'资料待核'
}

// The issuer publishes KRW history for the Korean ordinary share only.
const koreanIssuerLinks=Object.freeze([
  Object.freeze({label:'发行人收盘资料',url:'https://www.skhynix.com/ir/UI-FR-IR01/'}),
  Object.freeze({label:'发行人股价走势',url:'https://www.skhynix.com/ir/UI-FR-IR02/'}),
])
const noIssuerLinks=Object.freeze([])
export function stockIssuerMarketLinks(symbol){
  return symbol==='000660.KS'?koreanIssuerLinks:noIssuerLinks
}

const canonical=v=>v.normalize('NFKC').toLowerCase().trim()
export function filterStockDirectory(query){
  const terms=typeof query==='string'?canonical(query.slice(0,80)).split(/\s+/).filter(Boolean):[]
  return STOCK_DIRECTORY.filter(row=>{
    const text=canonical([row.symbol,row.name,stockShortName(row),row.market,row.type].filter(Boolean).join(' '))
    const compact=text.replace(/\s+/g,'')
    return terms.every(term=>text.includes(term)||compact.includes(term))
  })
}
