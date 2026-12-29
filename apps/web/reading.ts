import { useLayoutEffect, useRef, type RefObject } from 'react'

export type Reading = {id:string,offset:number}[]

// Keep only the visible strip. The shared list uses uniform rows in both densities.
export function useReading(list:RefObject<HTMLDivElement|null>,rows:{id:string}[],density:string,current?:string) {
  const saved = useRef<Reading>([])
  const last = useRef<{id:string,index:number}|undefined>(undefined)
  const focused = useRef<{id:string,control:string}|undefined>(undefined)
  // Inserting at a group boundary (including 99 -> 100 resources) can
  // remount a keyed row under a different parent. Keep the exact control.
  function preserveFocus() {
    const active=document.activeElement
    const id=active?.closest<HTMLElement>('.resource')?.dataset.id
    if (!active || !id || !list.current?.contains(active)) return
    const control=['.view','.pin-grip','.slot input','.name','.more','.tag-direct','.tag-overflow','.tag-count',
      '.row-actions button:nth-child(1)','.row-actions button:nth-child(2)','.row-actions button:nth-child(3)']
      .find(selector=>active.matches(selector))
    if (control) focused.current={id,control}
  }
  useLayoutEffect(()=>{
    const before=focused.current
    focused.current=undefined
    if (!before || document.activeElement!==document.body || !rows.some(row=>row.id===before.id)) return
    list.current?.querySelector<HTMLElement>('.resource[data-id="'+CSS.escape(before.id)+'"] '+before.control)
      ?.focus({preventScroll:true})
  },[rows])
  // A deletion or an edit can remove the currently inspected row from the
  // result. Prefer its successor, then the last remaining item.
  function focusRow(id:string) {
    const node = list.current
    if (!node || !rows.length) return false
    const target = rows.some(row=>row.id===id) ? id :
      last.current?.id===id ? rows[Math.min(last.current.index,rows.length-1)].id : undefined
    if (!target) return false
    const row = node.querySelector<HTMLElement>('.resource[data-id="'+CSS.escape(target)+'"]')
    if (!row?.getClientRects().length) return false
    row.scrollIntoView({block:'nearest'})
    row.querySelector<HTMLElement>('.view')?.focus({preventScroll:true})
    return true
  }
  function snapshot() {
    const node = list.current
    if (!node?.clientHeight) return saved.current
    const height = node.querySelector('.resource')?.getBoundingClientRect().height
    if (!height) return []
    const first = Math.floor(node.scrollTop/height)
    const end = Math.ceil((node.scrollTop+node.clientHeight)/height)
    const visible = rows.slice(first,end).map(({id},i)=>({id,offset:(first+i)*height-node.scrollTop}))
    const rank = ({id,offset}:Reading[number])=>id===current ? 0 : offset<0 ? 2 : 1
    return visible.sort((a,b)=>rank(a)-rank(b))
  }
  useLayoutEffect(()=>{
    const node = list.current
    if (!node) {
      saved.current = []
      return
    }
    if (current) last.current = {id:current,index:rows.findIndex(row=>row.id===current)}
    const remember = ()=>{ saved.current = snapshot() }
    function restore() {
      if (!node?.clientHeight) return
      const height = node.querySelector('.resource')?.getBoundingClientRect().height
      if (height) {
        let top = 0
        for (const {id,offset} of saved.current) {
          const index = rows.findIndex(row=>row.id===id)
          if (index<0) continue
          top = index*height-Math.min(Math.max(offset,1-height),node.clientHeight-height)
          break
        }
        node.scrollTop = top
      }
      remember()
    }
    let hidden = !node.clientHeight
    restore()
    function resize() {
      if (hidden) restore()
      else remember()
      hidden = !node?.clientHeight
    }
    node.addEventListener('scroll',remember)
    window.addEventListener('resize',resize)
    return ()=>{
      node.removeEventListener('scroll',remember)
      window.removeEventListener('resize',resize)
    }
  },[rows,density,current])
  return {snapshot,focusRow,preserveFocus,restore:(reading:Reading)=>{ saved.current = reading }}
}
