import {createHash} from 'node:crypto'

// One reviewed post and one exact text revision per case. No URL matching
// by prefix, imported account exports, or arbitrary prose in this channel.
const square='https://www.binance.com/zh-CN/square/'
const profile=square+'profile/Square-Creator-4e7146870'
const reviewed=[
  ['WLD','1073744','1da5c841d1cf96fe2a09c96312f159c7782c181bc533350bb0e6b23ff3a2ea28'],
  ['DYM','3826226637378','3c1877f3e3e50f7d6a674bf20a7889171e3385b17d01f4825862138c7f4d8034'],
  ['BTC','999495','ad74d6666b09513e7584707b45a982c03674d7071a39dd7d9e62df5beaac3abf']
]

function requirePublic(ok) {
  // Never echo rejected fields or values to build logs.
  if (!ok) throw Error('Unapproved public study data')
}

function fields(obj,keys) {
  requirePublic(obj && Object.getPrototypeOf(obj)===Object.prototype &&
    Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k)))
}

export function publicStudy(raw) {
  let data
  try { data=JSON.parse(raw) } catch { requirePublic(false) }
  // Reject duplicate keys and hidden/escaped payloads before bundling.
  requirePublic(raw.replaceAll('\r\n','\n')===JSON.stringify(data,null,2)+'\n')
  fields(data,['profile','cases'])
  requirePublic(data.profile===profile && Array.isArray(data.cases) && data.cases.length===reviewed.length)
  data.cases.forEach((row,i)=>{
    fields(row,['asset','source','title','summary','exercise'])
    fields(row.exercise,['question','answer'])
    const [asset,id,digest]=reviewed[i]
    requirePublic(row.asset===asset && row.source===square+'post/'+id)
    for (const text of [row.title,row.summary,row.exercise.question,row.exercise.answer]) {
      requirePublic(typeof text==='string' && /^[\p{Script=Han}A-Z ，。、？]{1,90}$/u.test(text))
    }
    requirePublic(createHash('sha256').update(JSON.stringify(row)).digest('hex')===digest)
  })
  return data
}
