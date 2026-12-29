import autoAnimate, { type AnimationController } from '@formkit/auto-animate'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { Query } from './Filters'

const easing='cubic-bezier(.2, .76, .24, 1)'
const reducedMotion='(prefers-reduced-motion: reduce)'

// Only observe a bounded strip of direct children. React removes interactive
// controls immediately and CSS owns entrances. Animate the siblings that move.
export function useReflow(ref:RefObject<HTMLDivElement|null>,enabled:boolean,density?:string) {
  useLayoutEffect(()=>{
    const parent=density ? ref.current?.querySelector<HTMLElement>('.row-track') : ref.current
    if (!enabled || !parent) return
    const media=matchMedia(reducedMotion)
    let controller:AnimationController|undefined
    let disposed=false
    function reset() {
      controller?.destroy?.()
      controller=undefined
      if (disposed || media.matches) return
      controller=autoAnimate(parent!,{duration:225,easing,animations:{add:false,remove:false}})
    }
    // densityChange owns the row geometry until it finishes or focus settles it.
    // Defer only observation, never an input, menu or write.
    const changing=density ? parent.getAnimations({subtree:true}).filter(a=>
      a.id==='library-enter' && a.effect?.getTiming().duration===218) : []
    if (changing.length) void Promise.allSettled(changing.map(a=>a.finished)).then(reset)
    else reset()
    function settle() {
      if (!controller || !parent!.getAnimations().length) return
      controller.disable()
      controller.enable()
    }
    media.addEventListener('change',reset)
    if (density) {
      parent.addEventListener('keydown',settle,true)
      parent.addEventListener('focusin',settle)
    }
    return ()=>{
      disposed=true
      media.removeEventListener('change',reset)
      parent.removeEventListener('keydown',settle,true)
      parent.removeEventListener('focusin',settle)
      controller?.destroy?.()
    }
  },[ref,enabled,density])
}

type View = {
  range?:string, query:string, filters:Query, density:string, sheet:boolean,
  current?:string, batch:boolean, ready:boolean
}

// Cancel only our preceding entrance. A pin reorder can be running independently.
function enter(target:Element|null,from:Keyframe,to:Keyframe,duration:number,delay=0) {
  if (!target) return
  for (const animation of target.getAnimations()) {
    if (animation.id==='library-enter') animation.cancel()
  }
  return target.animate([from,to],{id:'library-enter',duration,delay,fill:'backwards',easing})
}

function appear(target:Element|null,opacity:number,y:number,duration:number,delay=0) {
  return enter(target,{opacity,translate:'0 '+y+'px'},{opacity:1,translate:'0 0'},duration,delay)
}

export function usePageMotion(range:string|undefined,ready:boolean,type:string,query:string,batch:boolean) {
  const page = !ready ? null : range==='home' || range==='settings' || range==='recycle-bin' ? range : 'library'
  const previous = useRef<typeof page>(null)
  useLayoutEffect(()=>{
    const media=matchMedia(reducedMotion)
    function settle() {
      if (media.matches) for (const a of document.getAnimations()) {
        if (a.id==='library-enter' || a.id==='group-reorder') a.cancel()
      }
    }
    media.addEventListener('change',settle)
    return ()=>media.removeEventListener('change',settle)
  },[])
  useLayoutEffect(()=>{
    // Settings covers the originating page in the prototype. Going back to Home
    // or the recycle bin does not remount its contents there.
    const behind = previous.current
    if (page!=='settings') previous.current = page
    if (!page || page==='settings' || matchMedia(reducedMotion).matches) return
    if (page==='home') {
      if (behind==='home') return
      appear(document.querySelector('.home-brand'),0,-4,215)
      appear(document.querySelector('.home-search'),0,6,215,20)
      document.querySelectorAll('.home-grid a').forEach((tile,i)=>appear(tile,0,8,215,50+Math.min(i,10)*17))
      return
    }
    const screen = appear(document.getElementById('root'),.45,5,190)
    return ()=>screen?.cancel()
  },[page])

  const bin = useRef<{type:string,query:string,batch:boolean}|null>(null)
  useLayoutEffect(()=>{
    if (page==='settings') return
    const before = bin.current
    bin.current = page==='recycle-bin' ? {type,query,batch} : null
    if (!bin.current || matchMedia(reducedMotion).matches) return
    if (before?.batch!==batch) appear(document.querySelector('.workspace .tools'),.25,-4,170)
    if (before && (before.type!==type || before.query!==query)) {
      appear(document.querySelector('.workspace .empty-result') ?? document.querySelector('.bin-list'),.5,4,170)
    }
  },[page,type,query,batch])
}

function rise(target:Element|null,y:number) {
  enter(target,{opacity:.35,transform:'translateY('+y+'px)'},{opacity:1,transform:'none'},190)
}

export function useNavigationMotion(groups:boolean,tags:boolean) {
  const nav = useRef<HTMLElement>(null)
  const previous = useRef({groups,tags})
  useLayoutEffect(()=>{
    const before = previous.current
    previous.current = {groups,tags}
    if (!nav.current || matchMedia(reducedMotion).matches) return
    const [collections,labels] = nav.current.querySelectorAll('.nav-block')
    if (before.groups!==groups && collections?.querySelector('.collection-nav button')) {
      if (groups) rise(collections.querySelector('.nav-scroll'),-6)
      enter(labels.querySelector('.collection-heading'),{translate:groups?'0 -10px':'0 10px'},{translate:'0 0'},195)
      if (tags) rise(labels.querySelector('.nav-scroll'),groups?-9:9)
    } else if (before.tags!==tags && tags) rise(labels.querySelector('.nav-scroll'),-6)
  },[groups,tags])
  return nav
}

function densityChange(node:HTMLElement,rows:{id:string}[],compact:boolean) {
  const style = getComputedStyle(node)
  const standard = parseFloat(style.getPropertyValue('--row'))
  const small = parseFloat(style.getPropertyValue('--compact-row'))
  const delta = compact ? standard-small : small-standard
  const top = node.scrollTop/(compact ? small : standard)
  const first = Math.max(0,Math.floor(top)-1)
  const end = Math.min(rows.length,first+Math.ceil(node.clientHeight/small)+3)
  const moving:Animation[] = []
  // Keep offscreen content-visibility groups out of layout.
  for (let i=first;i<end;i++) {
    const row = node.querySelector('.resource[data-id="'+CSS.escape(rows[i].id)+'"]')
    if (!row) continue
    const motion = enter(row,{translate:'0 '+(i-top)*delta+'px',opacity:.65},{translate:'0 0',opacity:1},218)
    if (motion) moving.push(motion)
    const site = row.querySelector('.site')
    // A fallback may turn into a small image during the transition. Fade it
    // without enlarging a source that may already be at the 1.25× limit.
    if (compact && site?.matches('.fallback'))
      enter(site,{opacity:.6},{opacity:1},215)
    else if (!compact || site?.matches('[data-low-res=false]'))
      enter(site,{scale:compact?'1.3':'.78'},{scale:'1'},215)
  }
  // Focus can reveal a row while its translated bounds still extend the
  // scroll range. Settle before positioning a keyboard menu against that row.
  if (moving.length) {
    const settle = () => moving.forEach(motion=>motion.finish())
    node.addEventListener('focusin',settle,{once:true})
    void Promise.allSettled(moving.map(motion=>motion.finished)).then(()=>node.removeEventListener('focusin',settle))
  }
}

function conditions({pinned,inbox,ungrouped,group,tags}:Query) {
  return [pinned && 'pinned',inbox && 'inbox',ungrouped && 'ungrouped',group,...(tags ?? [])].filter(Boolean)
}

export function useLibraryMotion(list:RefObject<HTMLDivElement|null>,rows:{id:string}[],view:View) {
  const previous = useRef<View|null>(null)
  useLayoutEffect(()=>{
    const before = previous.current
    previous.current = view
    const node = list.current
    if (!before || !view.ready || !node || view.range==='recycle-bin' ||
        matchMedia(reducedMotion).matches) return
    const main = node.closest('main')!
    if (before.range==='settings' || before.range==='home' || before.range==='recycle-bin' && !view.range) return
    if (!before.ready || before.range!==view.range) {
      rise(node,8)
      rise(main.querySelector('h1'),4)
    } else if (before.density!==view.density) {
      densityChange(node,rows,view.density==='compact')
    } else if (before.filters!==view.filters && before.query===view.query) {
      const old = conditions(before.filters)
      const next = conditions(view.filters)
      if (old.length!==next.length || old.some((value,i)=>value!==next[i])) {
        rise(node,!old.length ? -9 : !next.length ? 9 : 4)
        enter(main.querySelector('.result-count'),{scale:'1.11',color:'var(--ring)'},
          {scale:'1',color:'var(--muted-foreground)'},225)
      }
    }
    const panel = node.closest('.workspace')?.querySelector('.library-detail')
    if (panel && before.current && view.current!==before.current) {
      rise(panel.querySelector('.resource-detail[data-editing=false]'),5)
    }
    if (!view.sheet && !!view.current!==!!before.current && view.range===before.range) {
      enter(node,{opacity:.78,transform:view.current?'translateX(8px)':'translateX(-8px)'},
        {opacity:1,transform:'none'},205)
    }
  })
}

export function usePinMotion(list:RefObject<HTMLDivElement|null>,rows:{id:string}[],density:string,
  grouped:boolean,pinned:boolean,dragging:boolean) {
  useReflow(list,pinned && !grouped && !dragging,density)
  const previousOrder = useRef<string[]>([])
  useLayoutEffect(()=>{
    const before = previousOrder.current
    const ids = grouped && pinned ? rows.map(row=>row.id) : []
    previousOrder.current = ids
    const node = list.current
    if (dragging || !node || !ids.length || ids.length!==before.length || ids.every((id,i)=>id===before[i]) ||
        matchMedia(reducedMotion).matches) return
    const positions = new Map(before.map((id,i)=>[id,i]))
    if (ids.some(id=>!positions.has(id))) return
    // Rows use one line height per density. Only animate changed rows in view,
    // without forcing the browser to lay out the skipped groups in a large list.
    const height = node.querySelector('.resource')?.getBoundingClientRect().height
    if (!height) return
    const first = Math.floor(node.scrollTop/height)
    const end = Math.ceil((node.scrollTop+node.clientHeight)/height)
    const motion:Animation[] = []
    for (let i=first;i<Math.min(ids.length,end);i++) {
      const distance = (positions.get(ids[i])!-i)*height
      if (!distance) continue
      const row = node.querySelector<HTMLElement>('.resource[data-id="'+CSS.escape(ids[i])+'"]')
      if (row) motion.push(row.animate([{translate:'0 '+distance+'px'},{translate:'0 0'}],
        {id:'group-reorder',duration:225,easing:'ease-in-out'}))
    }
    const settle=()=>motion.forEach(animation=>animation.cancel())
    node.addEventListener('focusin',settle)
    node.addEventListener('keydown',settle,true)
    return ()=>{
      node.removeEventListener('focusin',settle)
      node.removeEventListener('keydown',settle,true)
      settle()
    }
  },[rows,grouped,pinned,density,dragging])
}
