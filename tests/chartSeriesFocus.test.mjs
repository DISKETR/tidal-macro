import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {transform} from 'esbuild'
import {names} from '../lib/research.ts'
import {hookFixture,mediaFixture} from './reactHookFixture.mjs'

const path=new URL('../ui/chartSeriesFocus.jsx',import.meta.url)
const {code}=await transform(readFileSync(path,'utf8'),{loader:'jsx',format:'esm',target:'es2022'})
const {traceColors,cssTraceHex,createChartSeriesFocus}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
const six=Object.freeze(['btc','nasdaq','gold','usd','eth','vix'])
const original=Object.freeze(['#38d5b3','#f4bd66','#809bff','#c79bff','#7dd3fc','#ed7895'])
const white={canvas:'#ffffff',ink:'#000000'}
const black={canvas:'#000000',ink:'#ffffff'}
const swatch=/^#[\da-f]{6}$/i
const luma=source=>source.slice(1).match(/../g).reduce((n,c,i)=>{
  const v=parseInt(c,16)/255
  const linear=v<=.04045?v/12.92:((v+.055)/1.055)**2.4
  return n+linear*[.2126,.7152,.0722][i]
},0)
const ratio=(a,b)=>(Math.max(luma(a),luma(b))+.05)/(Math.min(luma(a),luma(b))+.05)

test('normal and unusable system palettes leave the original colors untouched',()=>{
  assert.strictEqual(traceColors(six,original,null,'btc'),original)
  assert.strictEqual(traceColors(six,original,{canvas:'#ff00ff',ink:'#eeeeee'},'btc'),original)
  assert.strictEqual(traceColors(['btc','btc'],original.slice(0,2),null,'btc').length,2)
  assert.equal(cssTraceHex('rgb(12, 128, 7)'),'#0c8007')
  assert.equal(cssTraceHex('rgb(256, 2, 4)'),null)
  assert.equal(cssTraceHex('rgba(255,255,255,0)'),null)
  assert.equal(cssTraceHex('#CABBAD'),'#cabbad')
})

test('all six tracks clear graph contrast on both system canvases',()=>{
  for(const theme of [white,black]) {
    const view=traceColors(six,original,theme)
    assert.equal(view.length,six.length)
    for(const paint of view) {
      assert.match(paint,swatch)
      assert(ratio(paint,theme.canvas)>=3.4,paint+' on '+theme.canvas)
      assert(ratio(paint,theme===white?'#cccccc':'#333333')>=3,paint+' against a shaded canvas')
    }
    assert.equal(new Set(view).size,six.length)
    assert.deepEqual(traceColors(six,original,theme,'already-hidden'),view)
  }
})

test('forced-color tracks contrast with the actual first-ink fill at every opacity, even when the first asset changes',()=>{
  const custom={canvas:'#27430b',ink:'#10b8bc'}
  const channel=color=>color.slice(1).match(/../g).map(value=>parseInt(value,16))
  // The two shipped renderers use 50/255 and 1/255 stops of the
  // first painted trace. Also sample unfilled Canvas (alpha 0).
  const composite=(bg,fg,a)=>'#'+channel(bg).map((color,i)=>
    Math.round(color+(channel(fg)[i]-color)*a).toString(16).padStart(2,'0')).join('')
  for(const theme of [custom,white,black]) {
    for(const start of [0,1,2,3,4,5]) {
      const keys=[...six.slice(start),...six.slice(0,start)]
      const colors=[...original.slice(start),...original.slice(0,start)]
      const paint=traceColors(keys,colors,theme)
      assert.deepEqual(paint,traceColors(keys,colors,theme,'already-hidden'))
      for(let step=0;step<=100;step++) {
        const alpha=(50/255)*step/100
        for(const [i,ink] of paint.entries())
          assert(ratio(ink,composite(theme.canvas,paint[0],alpha))>=3,
            `${keys[i]} (${ink}) against fill from ${paint[0]} at alpha ${alpha}, canvas ${theme.canvas}`)
        for(const focusKey of [keys[0],keys[2],keys[5]]) {
          const focused=traceColors(keys,colors,theme,focusKey)
          assert.equal(focused[keys.indexOf(focusKey)],theme.ink)
          assert(ratio(theme.ink,composite(theme.canvas,focused[0],alpha))>=3,
            `${focusKey} selected on ${theme.canvas} including its real fill`)
        }
      }
    }
  }
  assert.equal(cssTraceHex('rgba(39, 67, 11, 0.4)'),null,'a translucent inferred canvas is not a proved color pair')
})

test('asset IDs choose their own ink, without adding, removing, renaming or reordering any series',()=>{
  const reversed=[...six].reverse(), hues=[...original].reverse()
  for(const keys of [six,reversed]) {
    const input=keys===six?original:hues
    for(const theme of [white,black]) for(const focus of six) {
      const paint=traceColors(keys,input,theme,focus)
      assert.equal(paint.length,keys.length)
      assert.equal(paint[keys.indexOf(focus)],theme.ink)
      assert.equal(paint.filter(color=>color===theme.ink).length,1)
      assert.match(paint[0],swatch,'the real renderer appends hex opacity to the first area color')
      paint.forEach((color,i)=>{
        if(i&&keys[i]!==focus)assert.equal(color,theme===white?'rgba(0,0,0,0.1)':'rgba(255,255,255,0.1)')
      })
    }
  }
  assert.deepEqual(six,['btc','nasdaq','gold','usd','eth','vix'])
  assert.deepEqual(original,['#38d5b3','#f4bd66','#809bff','#c79bff','#7dd3fc','#ed7895'])
})

test('X06 native groups survive committed media changes without sharing identity or leaving listeners',()=>{
  const force='(forced-colors: active)', light='(prefers-color-scheme: light)'
  const media=mediaFixture({[light]:true})
  const lifecycle=hookFixture()
  const React={...lifecycle,useRef:current=>lifecycle.useState(()=>({current}))[0],
    createElement:(type,props,...children)=>({type,props:props||{},children}),
  }
  const {useSeriesFocus,SeriesFocus}=createChartSeriesFocus(React)
  const labels=six.map(id=>names[id])
  assert(labels.every(Boolean))
  const body={}
  let bg='rgb(24, 26, 32)', fg='rgb(255, 255, 255)'
  const globals={
    window:{matchMedia:media.matchMedia},document:{body},
    getComputedStyle(el){assert.equal(el,body);return {backgroundColor:bg,color:fg}},
  }
  const descriptors=Object.fromEntries(Object.keys(globals).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]))
  const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node?.type?[node,...nodes(node.children)]:[]
  const text=node=>typeof node==='string'?node:Array.isArray(node)?node.map(text).join(''):node?.children?text(node.children):''
  const radios=tree=>nodes(tree).filter(node=>node.type==='input')
  const labelText=tree=>nodes(tree).filter(node=>node.type==='label').map(text)
  const selected=tree=>radios(tree).filter(r=>r.props.checked).map(r=>r.props.value)
  const groupId=tree=>radios(tree)[0]?.props.name
  const status=tree=>text(nodes(tree).find(node=>node.props.role==='status'))
  const live=()=>[media.count(force),media.count(light)]
  function chart(){
    const controller=lifecycle.instance(), group=lifecycle.instance()
    return {
      render(keys=six,drawing=true){
        const colors=keys===six?original:keys.map(id=>original[six.indexOf(id)])
        const trace=controller.render(()=>useSeriesFocus(keys,colors,drawing))
        const tree=group.render(()=>SeriesFocus({controller:trace,keys,labels:keys.map(id=>names[id])}))
        return {trace,tree}
      },
      commit(){group.commit();controller.commit()},
      dispose(){group.dispose();controller.dispose()},
    }
  }
  const left=chart(),right=chart()
  try{
    for(const [key,value] of Object.entries(globals))
      Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})

    const server=lifecycle.snapshot(()=>useSeriesFocus(six,original,true))
    assert.equal(server.enabled,false)
    assert.equal(left.render().tree,null)
    assert.equal(right.render().trace.paint,original)
    assert.deepEqual(live(),[0,0],'snapshots and pre-commit render may not attach listeners')
    left.commit();right.commit()
    assert.deepEqual(live(),[2,2],'two real hook instances each subscribe to both queries')
    left.render(six.slice(0,1))
    left.render();left.commit()
    assert.deepEqual(live(),[2,2],'an abandoned single-series render does not replace the current subscriptions')

    bg='rgb(255, 255, 255)';fg='rgb(0, 0, 0)'
    media.change(force,true)
    const whiteLeft=left.render(), whiteRight=right.render()
    left.commit();right.commit()
    assert.deepEqual(live(),[2,2],'unchanged dependencies did not add subscriptions during theme rerender')
    assert.deepEqual(labelText(whiteLeft.tree),['全部曲线',...labels])
    const leftId=groupId(whiteLeft.tree),rightId=groupId(whiteRight.tree)
    assert(leftId&&rightId&&leftId!==rightId)
    assert.deepEqual(radios(whiteLeft.tree).map(r=>r.props.value),['',...six])
    assert(radios(whiteLeft.tree).every(r=>r.props.name===leftId&&r.props.type==='radio'&&r.props.tabIndex===undefined))
    assert(nodes(whiteLeft.tree).every(node=>!node.props.onKeyDown&&!node.props.onKeyUp))
    radios(whiteLeft.tree).find(r=>r.props.value==='gold').props.onChange()
    const focused=left.render()
    left.commit()
    assert.equal(focused.trace.active,'gold')
    assert.equal(focused.trace.paint[six.indexOf('gold')],white.ink)
    assert.deepEqual(selected(focused.tree),['gold'])
    assert.deepEqual(selected(right.render().tree),[''],'selection may not leak to the other chart')
    assert.equal(groupId(focused.tree),leftId)

    bg='rgb(0, 0, 0)';fg='rgb(255, 255, 255)'
    media.change(light,false)
    const dark=left.render()
    left.commit()
    assert.equal(dark.trace.paint[six.indexOf('gold')],black.ink)
    assert.equal(groupId(dark.tree),leftId)
    assert.equal(groupId(right.render().tree),rightId)
    const missing=left.render(six,false)
    assert(!missing.trace.active&&missing.trace.paint===original)
    assert.match(status(missing.tree),/没有可绘制的共同观测/)
    const hidden=left.render(six.filter(id=>id!=='gold'))
    assert(hidden.trace.missing&&!hidden.trace.active)
    assert.match(status(hidden.tree),/之前强调的资产目前未绘制/)
    assert.equal(left.render(six.slice(0,1)).tree,null)
    assert.deepEqual(live(),[2,2],'cleanup waits for an actual commit')
    left.commit()
    assert.deepEqual(live(),[1,1],'the other chart retains exactly its own subscriptions')
    left.render();left.commit()
    assert.deepEqual(live(),[2,2],'returning to multiple series creates one new subscription each')
    const restored=left.render()
    assert.equal(groupId(restored.tree),leftId)
    assert.equal(restored.trace.active,'gold','hiding and showing without choosing All must restore the original emphasis')
    assert.equal(radios(restored.tree)[0].props.onClick,undefined,'unchecked All uses native change, not two handlers')
    radios(restored.tree)[0].props.onChange()
    assert.deepEqual(selected(left.render().tree),[''])
    const again=left.render()
    radios(again.tree).find(r=>r.props.value==='gold').props.onChange()
    const withoutGold=six.filter(id=>id!=='gold')
    const pending=left.render(withoutGold)
    assert.deepEqual(selected(pending.tree),[''],'all is already the checked visible radio when a selected line is hidden')
    assert(pending.trace.missing)
    // A real activation of an already-selected radio has no native change.
    // The click on its enabled control/label clears only the hidden memory.
    const all=radios(pending.tree)[0]
    assert.equal(typeof all.props.onClick,'function','an explicit activation of checked All must clear pending emphasis')
    assert.equal(typeof all.props.onKeyDown,'function','only the already-checked pending All can need a Space fallback')
    all.props.onClick()
    const cleared=left.render(withoutGold)
    assert(!cleared.trace.missing&&!cleared.trace.active)
    assert.equal(radios(cleared.tree)[0].props.onClick,undefined,'no pending choice means the checked control has no special handler')
    const shownAgain=left.render()
    assert(!shownAgain.trace.active)
    assert.deepEqual(selected(shownAgain.tree),[''])

    fg=bg
    media.change(light,true)
    const invalid=left.render()
    assert(invalid.tree===null&&invalid.trace.paint===original,'an unusable system palette falls back to ordinary paint')
    fg='rgb(255, 255, 255)'
    media.change(force,false)
    const normal=left.render()
    left.commit()
    assert(normal.tree===null&&normal.trace.paint===original)
    left.dispose()
    assert.deepEqual(live(),[1,1])
    right.dispose()
    assert.deepEqual(live(),[0,0])
    media.change(force,true)
    assert.deepEqual(live(),[0,0],'there is no stale listener to recapture disposed state')
  }finally{
    try{left.dispose();right.dispose()}finally{
      for(const [key,descriptor] of Object.entries(descriptors)){
        if(descriptor) Object.defineProperty(globalThis,key,descriptor)
        else delete globalThis[key]
      }
    }
  }
})

test('only a complete standard Space on the focused checked All can reset hidden emphasis',()=>{
  const hooks=hookFixture(), instance=hooks.instance()
  const React={...hooks,useRef:current=>hooks.useState(()=>({current}))[0],
    createElement:(type,props,...children)=>({type,props:props||{},children}),
  }
  const {SeriesFocus}=createChartSeriesFocus(React)
  const document={activeElement:null}, input={checked:true,disabled:false,ownerDocument:document}
  document.activeElement=input
  const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node?.type?[node,...nodes(node.children)]:[]
  const selections=[]
  const select=key=>selections.push(key)
  const render=(key='',missing=true,enabled=true)=>{
    const tree=instance.render(()=>SeriesFocus({controller:{key,missing,enabled,drawing:true,select},keys:six,labels:six}))
    instance.commit()
    return nodes(tree).filter(n=>n.type==='input').map(n=>n.props)
  }
  function event(method,props,overrides={}){
    const data={key:' ',currentTarget:input,target:input,isTrusted:true,nativeEvent:{isComposing:false},
      repeat:false,altKey:false,ctrlKey:false,shiftKey:false,metaKey:false,defaultPrevented:false,
      preventDefault(){this.defaultPrevented=true},...overrides,
    }
    assert.equal(typeof props[method],'function',method+' is available in the narrowly scoped pending case')
    props[method](data)
    return data.defaultPrevented
  }
  const [pending,...others]=render()
  try{
    assert(pending.checked)
    for(const props of others)assert(!props.onKeyDown&&!props.onKeyUp&&!props.onBlur)
    for(const props of [render('btc',false)[0],render('',false)[0]]){
      assert(!props.onKeyDown&&!props.onKeyUp&&!props.onBlur,'normal radios use the browser default')
    }
    const [all]=render()
    const down=props=>event('onKeyDown',all,props), up=props=>event('onKeyUp',all,props)
    assert.equal(up(),false,'unarmed release has no effect')
    assert.equal(down({repeat:true}),false,'an unarmed autorepeat does not become a press')
    assert.equal(up(),false)
    for(const modifiers of [{shiftKey:true},{altKey:true},{ctrlKey:true},{metaKey:true},{nativeEvent:{isComposing:true}},
      {key:'ArrowRight'},{key:'Enter'},{key:'Tab'},{key:'Escape'},{target:{}},{isTrusted:false}]){
      assert.equal(down(modifiers),false,'unrelated or modified input is not consumed')
      assert.equal(up(modifiers),false)
    }
    assert.deepEqual(selections,[])

    assert.equal(down(),true)
    assert.equal(down({repeat:true}),true,'browser repeat may be prevented only while legitimately armed')
    assert.equal(down({repeat:true}),true)
    assert.deepEqual(selections,[],'neither initial keydown nor holding commits early')
    assert.equal(up(),true)
    assert.deepEqual(selections,[''],'one Space release clears the hidden memory exactly once')
    assert.equal(up(),false)

    assert.equal(down(),true)
    assert.equal(typeof all.onBlur,'function')
    all.onBlur();assert.equal(up(),false,'blur cancels even if the same node later regains focus')
    assert.equal(down(),true)
    assert.equal(down({key:'Shift',shiftKey:true}),false)
    assert.equal(up(),false,'pressing then releasing a modifier cancels the pending sequence')
    assert.equal(down(),true)
    assert.equal(up({metaKey:true}),false)
    assert.equal(down(),true)
    document.activeElement={}
    assert.equal(up(),false,'focus lost before keyup cannot clear a remembered series')
    document.activeElement=input
    assert.equal(down(),true)
    input.disabled=true
    assert.equal(up(),false,'a disabled control cancels an armed activation')
    assert.equal(down(),false,'disabled does not consume space')
    input.disabled=false
    input.checked=false
    assert.equal(down(),false,'unchecked and normal native behavior stays untouched')
    input.checked=true
    assert.deepEqual(selections,[''])

    assert.equal(down(),true)
    render('btc',false)
    const [reopened]=render()
    assert.equal(event('onKeyUp',reopened),false,'a committed pending-state change cancels even if later rearmed UI is shown')
    assert.deepEqual(selections,[''])
    assert.equal(event('onKeyDown',reopened),true)
    reopened.onClick() // pointer activation during the physical key hold
    assert.equal(event('onKeyUp',reopened),false)
    assert.deepEqual(selections,['',''],'pointer and a delayed keyboard release do not post twice')
  }finally{instance.dispose()}
})
