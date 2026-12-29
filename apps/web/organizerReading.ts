export function viewport(target:HTMLElement) {
  const dialog=target.closest<HTMLElement>('.collection-dialog')!
  return dialog.classList.contains('whole') ? dialog : target.closest<HTMLElement>('.collection-fields') ?? dialog
}

// Find the row crossing an edge without measuring all 500 possible items.
function rowAt(list:HTMLElement,y:number) {
  const rows=list.children
  let low=0,high=rows.length
  while (low<high) {
    const mid=(low+high)>>>1
    if (rows[mid].getBoundingClientRect().bottom<=y) low=mid+1
    else high=mid
  }
  return rows.item(low) as HTMLElement|null
}

export function bookmark(fields:HTMLElement) {
  const area=viewport(fields)
  const top=area.getBoundingClientRect().top+area.clientTop
  const list=fields.querySelector<HTMLElement>('details[open] ul')
  const row=list && rowAt(list,top)
  const detail=row && row.getBoundingClientRect().top<top+area.clientHeight
  const node=detail ? row : fields.querySelector('select')!
  return {node,detail:!!detail,offset:node.getBoundingClientRect().top-top,
    end:area.scrollHeight-area.scrollTop-area.clientHeight<=1}
}

export type Bookmark=ReturnType<typeof bookmark>

export function resume(mark:Bookmark) {
  const area=viewport(mark.node)
  if (mark.end) area.scrollTop=area.scrollHeight
  else {
    const top=area.getBoundingClientRect().top+area.clientTop
    const row=mark.node.getBoundingClientRect()
    // The select is just a reference point for configuration. It can be
    // above the viewport when the user is working on the move button.
    const offset=mark.detail ? Math.max(1-row.height,
      Math.min(mark.offset,Math.max(0,area.clientHeight-row.height))) : mark.offset
    area.scrollTop+=row.top-top-offset
  }
}

export function pageReview(e:React.KeyboardEvent<HTMLDetailsElement>) {
  const details=e.currentTarget
  if (!details.open || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey ||
      !['PageDown','PageUp','Home','End'].includes(e.key)) return
  e.preventDefault()
  const area=viewport(details)
  if (e.key==='End' || e.key==='Home') {
    area.scrollTop=e.key==='End'?area.scrollHeight:0
    return
  }
  const down=e.key==='PageDown', height=area.clientHeight
  const top=area.getBoundingClientRect().top+area.clientTop
  const edge=down?top+height:top
  const row=rowAt(details.querySelector('ul')!,edge)?.getBoundingClientRect()
  // Keep a line of overlap on tall items. If the cut item fits in one
  // viewport, move its near edge into the next page in either direction.
  let step=Math.max(1,height-30)
  if (row && row.top<edge && row.height<=height) {
    step=Math.min(step,down?row.top-top:top+height-row.bottom)
  }
  area.scrollTop+=(down?1:-1)*Math.max(1,Math.floor(step))
}
