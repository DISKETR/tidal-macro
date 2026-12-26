// Binance spot daily 1m ZIP files, pinned to each adjacent .CHECKSUM.
// https://data.binance.vision/data/spot/daily/klines/{symbol}/1m/{file}.zip
// UTC timestamps in the ZIP are microseconds. An endpoint uses the close
// of the minute immediately *before* it. No futures, current quotes or fills.
const archives={
  'BTCUSDT-1m-2026-12-02':'5a0313902909538c81d4076f4e921d5bba88f49c29ed6b4f3f733c1b172a522f',
  'BTCUSDT-1m-2026-12-03':'a416d6ba4543906f3d28f7ffb39884520388c2b0b9b86c913a24243e11c433b1',
  'BTCUSDT-1m-2026-12-04':'9d21946bc7945200dc60cb88c7515b6e70e79c56552eec0a479728a4761a943c',
  'BTCUSDT-1m-2026-12-05':'b3e9f3ceedb8cefe6af821515083921536014bb66ed6eb25ecbb7a81bf6e8ae1',
  'BTCUSDT-1m-2026-12-06':'6cb96707fcb6e46cacaa1e6b732b100bfd583b15883e158fbdf6edf16d2d4310',
  'BTCUSDT-1m-2026-12-07':'acdba39e4e7b37f181550450873cde681e418cf1cf518a46a1f46c720744d064',
  'BTCUSDT-1m-2026-12-08':'e9bd6229410c2a9927baa541bf1d529066169a74833b48cf04d5d882ae643b82',
  'BTCUSDT-1m-2026-12-09':'f01b39cc953e8227242edf7adb053904ab3f7a11a7dc2e2392131d5aab3b7cb0',
  'BTCUSDT-1m-2026-12-10':'eb2aa9cbdb0b97e0188879bf13270fb9a7a9e4597617314c705015e9f19a3ecb',
  'BTCUSDT-1m-2026-12-11':'851e56e4146009a825810601618d1fc372e53545a0c6709d715a380613fb4eca',
  'BTCUSDT-1m-2026-12-12':'cd8bf314ed54687012306535fe187f8563abe0234873ae2d0994ae10374b052d',
  'BTCUSDT-1m-2026-12-13':'84b17903a9098564010ef837d210651af613ead2cf15be447e3690dbee87eafe',
  'BTCUSDT-1m-2026-12-14':'11db84a4616cde4c2ebc3f2c26673b587466037e1d7e948f98fafbd449c6bda3',
  'BTCUSDT-1m-2026-12-15':'17835f62f2a03f6f40758ffe341c7c35ada6b8245eb8dc08feccd3e648336ce3',
  'BTCUSDT-1m-2026-12-16':'654729c5e4440ec967e8499631a456dc173f1242cf84df43ecfec8c5c6657f7a',
  'BTCUSDT-1m-2026-12-17':'dacea061611e82d5a10e4822a2f6043abbc5fe05dc26db61211b89847df35ede',
  'ETHUSDT-1m-2026-12-10':'28f998dc92c21f06d4159c447efcf3a0cf2b9f23cdc2b5e909ebd28c837950a4',
  'ETHUSDT-1m-2026-12-11':'46bef632adb3bfd5b1b1f5cf2bd1155c8a12edef8d7d20c28bfa43c38207e964',
  'ETHUSDT-1m-2026-12-17':'6d62cd19b1be01dca5e6983f11685b502ef0cbaebd3fdaf973d957e5b2871912',
}

// Continue the baseline chart from its last verified 504-minute bin.
// Rows are [offset in minutes, first open, last close, minimum low, maximum high].
const weeks={
  dec26:{
    topic:'fed',iso:'2026-12-09T19:00Z',
    BTCUSDT:{'-10080':["2026-12-02T18:59Z",59406.87],0:["2026-12-09T18:59Z",50919.22],10080:["2026-12-16T18:59Z",43400.82]},
    boundary:[2520,46755.92,46695.4,45649.23,47066.84],
    tail:[
      [3024,46695.4,47520.24,46575.8,47743.37],
      [3528,47520.23,47967.38,47387.67,48000],
      [4032,47967.38,48095.99,47647.11,48287.99],
      [4536,48095.99,48364.11,47405.13,48745.12],
      [5040,48363.89,47982.39,47507.97,48688],
      [5544,47982.39,47636.76,47440.44,48164.16],
      [6048,47636.76,47326.85,47127.43,48031.87],
      [6552,47326.85,46883.5,46600,47353.05],
      [7056,46883.38,45717.23,45055,46947.6],
      [7560,45717.23,44651.55,43675,45747.08],
      [8064,44651.56,45076.97,44621.22,46185.45],
      [8568,45076.96,44646.21,44127.26,45864.08],
      [9072,44646.2,43715.7,43411,45239.99],
      [9576,43715.69,43400.82,42507,44435.99],
    ],
  },
  nov26:{
    topic:'cpi',iso:'2026-12-10T13:30Z',
    BTCUSDT:{'-10080':["2026-12-03T13:29Z",51891.49],0:["2026-12-10T13:29Z",48508.93],10080:["2026-12-17T13:29Z",45601.82]},
    ETHUSDT:{0:["2026-12-10T13:29Z",1478.93], 5:["2026-12-10T13:34Z",1468.11], 60:["2026-12-10T14:29Z",1472.96], 240:["2026-12-10T17:29Z",1474.79], 1440:["2026-12-11T13:29Z",1450.29], 10080:["2026-12-17T13:29Z",1440.62]},
    boundary:[1512,46098.14,46778.54,45649.23,47066.84],
    tail:[
      [2016,46778.53,47626.75,46738.53,47791.72],
      [2520,47626.75,48130.19,47387.67,48287.99],
      [3024,48130.19,47721.51,47405.13,48252.54],
      [3528,47721.5,48437.08,47679.22,48745.12],
      [4032,48437.09,47627.02,47440.44,48450],
      [4536,47627.03,47646.44,47474,48164.16],
      [5040,47646.43,46838.79,46755,47893.75],
      [5544,46838.8,46552.62,46462.8,47300.99],
      [6048,46552.62,45456,45055,46880.65],
      [6552,45455.99,45400,43675,45515.97],
      [7056,45400.01,45689.51,44641,46185.45],
      [7560,45689.52,44841.94,44127.26,45720.17],
      [8064,44841.81,43933.88,43411,45239.99],
      [8568,43933.88,43817.45,42507,44435.99],
      [9072,43817.45,45050.95,43742.99,45363],
      [9576,45050.95,45601.82,44795.89,45947.18],
    ],
  },
}

// Extend only the matching published manifest, preserving the historical
// record as an independent input for missing-window and archive checks.
export function withWeekEvidence(manifest) {
  const {dec26,nov26}=weeks
  const copy=points=>Object.fromEntries(Object.entries(points).map(([n,pair])=>[n,[...pair]]))
  const cpi=manifest?.cases?.nov26
  if (cpi?.iso!==nov26.iso || !manifest.archives || manifest.cases.dec26 || cpi.ETHUSDT || cpi.BTCUSDT?.[10080] ||
      [-10080,0].some(n=>cpi.BTCUSDT?.[n]?.[0]!==nov26.BTCUSDT[n][0] ||
        cpi.BTCUSDT[n][1]!==nov26.BTCUSDT[n][1])) return manifest
  for (const [file,sha] of Object.entries(archives)) {
    if (Object.hasOwn(manifest.archives,file) && manifest.archives[file]!==sha) return manifest
  }
  return {...manifest,archives:{...archives,...manifest.archives},cases:{...manifest.cases,
    dec26:{iso:dec26.iso,BTCUSDT:copy(dec26.BTCUSDT)},
    nov26:{...cpi,BTCUSDT:{...cpi.BTCUSDT,10080:[...nov26.BTCUSDT[10080]]},ETHUSDT:copy(nov26.ETHUSDT)},
  }}
}

// Attach the entire verified tail only after disclosure and the final close.
// Never overwrite a revised record or expose the new endpoint to blind review.
export function withWeekRecord(event,record,now,revealed) {
  if (!Object.hasOwn(weeks,event?.id)) return record
  const week=weeks[event.id]
  const mark=record?.marks?.[10080]
  const rows=mark?.candles
  if (revealed!==true || week.iso!==event.iso || week.topic!==event.topic ||
      record?.iso!==week.iso || !Number.isFinite(now) || now<Date.parse(week.iso)+10080*60000 ||
      mark?.to!==null || mark.from!==week.BTCUSDT[-10080][1] || mark.base!==week.BTCUSDT[0][1] ||
      !Array.isArray(rows) || rows.length+week.tail.length!==40 ||
      !rows.every((r,i)=>Array.isArray(r) && r.length===5 && r[0]===(i-20)*504) ||
      !week.boundary.every((value,i)=>rows.at(-1)?.[i]===value)) return record
  const complete={...mark,to:week.BTCUSDT[10080][1],candles:rows.concat(week.tail.map(row=>[...row]))}
  return {...record,marks:{...record.marks,10080:complete}}
}
