import {mayRestore,visitIdentity,watchRestore} from './visit.js'

// Native Tab scrolling can leave controls behind the sticky bar or clip
// them inside a scroll container. Preserve the user's focus and tab order.
export function revealFocus(target,track) {
  if (target.tabIndex<0 || !target.matches(':focus-visible')) return
  function reveal() {
    if (document.activeElement!==target) return
    const box=target.getBoundingClientRect()
    const dialog=target.closest('dialog')
    const bar=dialog ? dialog.querySelector('.chartHeading') : target.closest('main')?.querySelector('header.top')
    const header=bar && !bar.contains(target) ? bar.getBoundingClientRect().bottom : 0
    const viewport=window.visualViewport
    const top=viewport?.offsetTop ?? 0
    const bottom=top+(viewport?.height ?? window.innerHeight)
    const center=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)
    // On horizontal strips the centre may be visible while part of
    // the label is still clipped by the scrollport.
    const bounds=track?.getBoundingClientRect()
    const clipped=bounds && (box.left<bounds.left+3 || box.right>bounds.right-3)
    if (clipped || box.top<Math.max(header,top)+6 || box.bottom>bottom-6 || !target.contains(center)) {
      target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
    }
  }
  reveal()
  // WebKit can apply another native scroll after the first frame when
  // tabbing quickly out of the memo. Recheck once, only for the active item.
  requestAnimationFrame(()=>requestAnimationFrame(reveal))
}


// A deliberate local action may remove its focused control. Preserve the
// reader's place, but only for that activation, route entry and next paint.
export function updateWithLocalFocus(trigger,update,next,{moveFromRetained=false}={}) {
  const root=trigger?.ownerDocument,view=root?.defaultView
  const entry=view && root.activeElement===trigger ? visitIdentity() : null
  if (!entry) return update()
  const before=view.location.href
  const guard=watchRestore(root,{formInput:true})
  guard.target=trigger
  try {
    update()
    const expected=view.location.href
    view.requestAnimationFrame(()=>{
      try {
        const active=root.activeElement
        const removed=!trigger.isConnected && active===root.body
        const deliberate=moveFromRetained && active===trigger && expected!==before
        if ((!removed && !deliberate) || view.location.href!==expected || visitIdentity()!==entry) return
        const target=next()
        if (!target?.isConnected || target.ownerDocument!==root || target.disabled ||
            !mayRestore(guard,target,root)) return
        target.focus({preventScroll:true})
        revealFocus(target)
      } finally {guard.stop()}
    })
  } catch(error) {
    guard.stop()
    throw error
  }
}
