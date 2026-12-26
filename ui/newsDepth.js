import {events} from '../lib/events.ts'
import {storyRelease} from './eventContext.js'
import {releaseForStory} from './releaseNews.js'
import {storyAnalysis} from './releaseNewsAnalysis.js'

const event={id:'event',label:'内置事件'}
const release={id:'release',label:'发布研究'}
const analysis={id:'analysis',label:'条件推演'}
const headline={id:'headline',label:'仅标题'}
export const newsDepthOptions=[event,release,analysis,headline]

export function newsDepth(story,now) {
  // Stories with an ID take the event detail route, which never renders
  // StoryReleaseLink. Only a verified, published result qualifies here.
  if (story?.id) {
    const known=events.find(item=>item.id===story.id)
    return known && known.title===story.title && storyRelease(story,now).phase==='published'
      ? event : headline
  }
  if (releaseForStory(story,now)) return release
  return storyAnalysis(story,now) ? analysis : headline
}
