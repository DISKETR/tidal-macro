import {mayRestore,visitIdentity,watchRestore} from './visit.js'

const permitsReveal=target=>!(target.tabIndex<0) && target.matches(':focus-visible')
let managedTarget
const handoffRevision=new WeakMap()

function revealPosition(target,track) {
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
  // A pinch zoom narrows the visual viewport without changing the layout
  // viewport. Centre only if a whole control fits and is cut off sideways.
  const cropped=viewport?.scale>1 && box.width+8<=viewport.width &&
    (box.left<viewport.offsetLeft+4 || box.right>viewport.offsetLeft+viewport.width-4)
  if (cropped || clipped || box.top<Math.max(header,top)+6 || box.bottom>bottom-6 || !target.contains(center)) {
    target.scrollIntoView({block:'center',inline:cropped?'center':'nearest',behavior:'instant'})
  }
}

// Native Tab scrolling can leave controls behind the sticky bar or clip
// them inside a scroll container. Preserve the user's focus and tab order.
export function revealFocus(target,track) {
  // An ancestor's synchronous focus handler must not register a second,
  // unguarded scroll for a managed handoff to this exact element.
  if (managedTarget===target || !permitsReveal(target)) return
  const revision=handoffRevision.get(target)
  const reveal=()=>{
    // A queued native check from before a handoff cannot revive merely
    // because focus has returned to that same element.
    if (handoffRevision.get(target)===revision) revealPosition(target,track)
  }
  reveal()
  // WebKit can apply another native scroll after the first frame when
  // tabbing quickly out of the memo. Recheck once, only for the active item.
  requestAnimationFrame(()=>requestAnimationFrame(reveal))
}

// This caller owns an immediate scroll. Do not let normal Tab reveal enqueue
// a second scroll for this same focus, or revive an already queued check.
export function focusForExplicitScroll(target) {
  handoffRevision.set(target,{})
  const prior=managedTarget
  managedTarget=target
  try {target.focus({preventScroll:true})} finally {managedTarget=prior}
}

// A deliberate local action may remove its focused control. Preserve the
// reader's place without taking control of a later keyboard or scroll action.
export function updateWithLocalFocus(trigger,update,next,{moveFromRetained=false,afterCommit}={}) {
  const root=trigger?.ownerDocument,view=root?.defaultView
  const entry=view && root.activeElement===trigger ? visitIdentity() : null
  if (!entry) return update()
  const before=view.location.href
  let pending,unsubscribe,expected,started=false,done=false
  function clearPending() {
    if (pending!=null) view.cancelAnimationFrame?.(pending)
    pending=null
    const dispose=unsubscribe
    unsubscribe=null
    dispose?.()
  }
  function stop() {
    if (done) return
    done=true
    clearPending()
    guard.stop()
  }
  const guard=watchRestore(root,{formInput:true,onCancel:stop})
  guard.target=trigger
  function checked(run) {
    if (done) return
    try {run()} catch(error) {stop();throw error}
  }
  function frame(run) {
    if (done) return
    pending=view.requestAnimationFrame(()=>{
      pending=null
      checked(run)
    })
  }
  const sameVisit=()=>!done && view.location.href===expected && visitIdentity()===entry
  function handoff() {
    if (started || done) return
    started=true
    clearPending()
    const active=root.activeElement
    const removed=!trigger.isConnected && active===root.body
    const deliberate=moveFromRetained && active===trigger && expected!==before
    if ((!removed && !deliberate) || !sameVisit()) return stop()
    const target=next()
    if (!target?.isConnected || target.ownerDocument!==root || target.disabled ||
        !mayRestore(guard,target,root)) return stop()
    guard.target=target // The native focusin from our own handoff is not new reader intent.
    handoffRevision.set(target,{})
    const prior=managedTarget
    managedTarget=target
    try {target.focus({preventScroll:true})} finally {managedTarget=prior}
    // Only this deliberate handoff can reveal a pointer-focused control.
    // Keep the browser's input modality and normal focus-ring rules intact.
    const canRecheck=()=>sameVisit() && target.isConnected && !target.disabled &&
      root.activeElement===target && target.tabIndex>=0 && mayRestore(guard,target,root)
    if (!canRecheck()) return stop()
    revealPosition(target)
    // Keep the native double-frame recovery, but carry the intent and
    // route guard through it. Cancel its remaining frame as soon as the
    // reader interacts again, without removing focus from the control.
    frame(()=>{
      if (!canRecheck()) return stop()
      frame(()=>{
        try {if (canRecheck()) revealPosition(target)} finally {stop()}
      })
    })
  }
  try {
    update()
    expected=view.location.href
    const dispose=afterCommit?.(()=>checked(()=>{
      // Ignore an unrelated commit. The opt-in caller must have replaced
      // this exact trigger before its DOM is eligible for a handoff.
      if (!trigger.isConnected && next()?.isConnected) handoff()
    }),stop)
    if (started || done) dispose?.()
    else {
      unsubscribe=dispose
      frame(handoff) // Non-React or late commits retain the existing fallback.
    }
  } catch(error) {
    stop()
    throw error
  }
}
