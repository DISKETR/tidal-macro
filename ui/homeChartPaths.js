// Coordinates come from the same category indices and signed values as the
// existing chart. Paths keep every supplied point, including on long ranges.
const coordinate=value=>Math.round(value*1000)/1000

export function lineGeometry(xs,ys,baseY) {
  let line='',area='',segment='',start=null,end=null
  const close=()=>{
    if (segment) {
      line+=segment
      if (Number.isFinite(baseY)) area+=segment+'L'+end+','+coordinate(baseY)+'L'+start+','+coordinate(baseY)+'Z'
    }
    segment='';start=null;end=null
  }
  for (let i=0;i<xs.length;i++) {
    const x=xs[i],y=ys[i]
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      close()
      continue
    }
    const point=coordinate(x)
    if (!segment) start=point
    segment+=(segment?'L':'M')+point+','+coordinate(y)
    end=point
  }
  close()
  return {line,area}
}

// An ordinal axis is spaced by observations, not calendar days. Keep the
// later category at an exact halfway point, like Math.round ordinal snapping.
export function nearestSample(xs,x) {
  if (!xs.length || !Number.isFinite(x)) return -1
  if (x<=xs[0]) return 0
  const end=xs.length-1
  if (x>=xs[end]) return end
  let lo=0,hi=end
  while (hi-lo>1) {
    const mid=(lo+hi)>>1
    if (xs[mid]<=x) lo=mid
    else hi=mid
  }
  return x-xs[lo]<xs[hi]-x ? lo : hi
}

// A physical pointer can round the outer category by half a CSS pixel.
// Only extend further for an actually painted end bar, never its blank gutter.
export function hitSample(x,y,plot,xs,bars,pixelX=.5,pixelY=.5) {
  if (y<plot.y-pixelY || y>plot.y+plot.height+pixelY) return -1
  if (x>=plot.x-pixelX && x<=plot.x+plot.width+pixelX) return nearestSample(xs,x)
  const edge=x<plot.x ? bars?.[0] : bars?.at(-1)
  if (edge?.height>0 && x>=edge.x-pixelX && x<=edge.x+edge.width+pixelX &&
      y>=edge.y-pixelY && y<=edge.y+edge.height+pixelY) return edge.index
  return -1
}

export function tooltipLocation(point,width,height,box) {
  const margin=12
  const place=(at,size,limit)=>Math.max(0,Math.min(Math.max(0,limit-size),
    at+margin+size<=limit ? at+margin : at-margin-size))
  return {left:place(point.x,box.width,width),top:place(point.y,box.height,height)}
}
