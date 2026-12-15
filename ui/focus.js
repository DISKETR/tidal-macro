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
