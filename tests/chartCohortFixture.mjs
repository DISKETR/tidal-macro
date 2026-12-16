import {clock,sample} from './observationFixtures.mjs'

export const cohortAssets=['btc','nasdaq','gold','usd']
export const cohortFrom='2026-12-08', cohortTo='2026-12-10'
export const cohortClock=clock+10000
export function cohortMarket(mode,release) {
  const batch=sample(false)
  batch.asOf=new Date(clock+release*1000).toISOString()
  const gold=batch.series.gold
  // Keep prices unchanged; one earlier holiday-like missing row makes the
  // four-leg intersection observably different from the three visible legs.
  gold.points=gold.points.filter(([day])=>day!=='2026-12-09' && (mode!=='endpoint' || day!==cohortFrom))
  if(mode==='missing') delete batch.series.gold
  if(mode==='empty') gold.points=[]
  return batch
}
