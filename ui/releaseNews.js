import {archiveReleaseId,batches} from './releaseStudyArchive.js'
import {stamp} from './closed.js'
import {historicalReleases,releaseIdentity} from './releaseStudy.js'

// Confirmed feed titles, keyed by the event that independently owns the
// official URL. BEA sometimes abbreviates URLs and the feed mixes national
// and regional income and GDP releases under the same topic.
const titles=new Map([
  ['bea-pce-2026-06-25','Personal Income and Outlays, May 2026'],
  ['bea-pce-2026-07-30','Personal Income and Outlays, June 2026'],
  ['bea-pce-2026-08-26','Personal Income and Outlays, July 2026'],
  ['bea-pce-2026-10-29','Personal Income and Outlays, September 2026'],
  ['bea-pce-2026-11-25','Personal Income and Outlays, October 2026'],
  ['bea-gdp-2026-11-25','GDP, (Second Estimate) and Corporate Profits, 3rd Quarter 2026']
])

for (const batch of batches) {
  for (const topic of ['gdp','pce']) {
    if (batch[topic]?.article) titles.set(archiveReleaseId(topic,batch.iso),batch[topic].article)
  }
}

// News routes use article URLs. A schedule URL can cover many releases, and
// two different national releases can have the same publication timestamp.
export function releaseForStory(story,now) {
  if (story?.source!=='BEA' || !Number.isFinite(now)) return null
  const published=stamp(story.iso)
  if (!(published<=now)) return null
  const event=historicalReleases.find(item=>item.url===story.url && item.source===story.source &&
    item.topic===story.topic && stamp(item.iso)===published)
  if (!event || (story.id!=null && story.id!==event.id)) return null
  if (!titles.has(event.id) || story.raw!==titles.get(event.id)) return null
  return releaseIdentity(event)
}

export function newsForRelease(event,stories,now) {
  const identity=releaseIdentity(event)
  if (!identity || !Array.isArray(stories)) return null
  const story=stories.find(item=>item?.url===identity.url)
  return releaseForStory(story,now)?.id===identity.id ? story : null
}
