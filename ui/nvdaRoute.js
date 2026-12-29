export const researchId='nvda-research'
export const researchHash='#asset/'+researchId
export const trackingAnchor='tracking:nvda-research'
export const stockAnchor='stock:nvda-research'

// Only the canonical, unpinned address owns this view. Any source
// citation (even a partial one) remains with the evidence reader.
export function isNvdaRoute(hash) {
  return hash===researchHash
}
