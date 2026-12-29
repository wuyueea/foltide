import { modalSelector } from './modalState'
import { useCallback, useRef, useState } from 'react'
import type { Resource } from './model'

type Batch = { ids: Set<string>, anchor?: string }

export function useSelection(items: Resource[], initial?: string, onGesture?:()=>void) {
  // Null means browsing. An empty set is still an active batch.
  const [batch, setBatch] = useState<Batch | null>(() =>
    initial ? { ids: new Set([initial]), anchor: initial } : null)
  const lastRow = useRef<HTMLElement | null>(null)
  const selected = batch ? items.filter(item => batch.ids.has(item.id)) : []
  const select = useCallback((id: string, range = false, append = false) => {
    onGesture?.()
    setBatch(prev => {
      if (range) {
        const start = items.findIndex(item => item.id === prev?.anchor)
        const end = items.findIndex(item => item.id === id)
        if (end < 0) return prev
        const ids = new Set(append ? prev?.ids : [])
        if (start < 0) {
          ids.add(id)
          return { ids, anchor: id }
        }
        for (let i = Math.min(start,end); i <= Math.max(start,end); i++) ids.add(items[i].id)
        return { ids, anchor: prev?.anchor }
      }
      const ids = new Set(prev?.ids)
      if (!ids.delete(id)) ids.add(id)
      return { ids, anchor: id }
    })
  }, [items,onGesture])

  function all() {
    onGesture?.()
    if (items.length) setBatch({ ids: new Set(items.map(item => item.id)) })
  }
  function exit() {
    onGesture?.()
    setBatch(null)
    const row = lastRow.current
    if (row?.getClientRects().length) {
      row.querySelector<HTMLElement>('.view')?.focus({preventScroll:true})
      row.scrollIntoView({block:'nearest'})
    }
  }
  return { batch, selected, select, all, exit, lastRow, reset: setBatch }
}
export type Selection = ReturnType<typeof useSelection>

export function localControl(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable ||
    !!target.closest('textarea,select,input:not([type=checkbox]),'+modalSelector+':not(.library-detail)'))
}

export function localKey(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229 || event.defaultPrevented || localControl(event.target)
}
