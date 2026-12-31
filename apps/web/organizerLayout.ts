import { useLayoutEffect, useState } from 'react'

// Only shorten the summary. Both the path and the operation keep their
// original names and IDs. Measure at the two different rendered weights.
function brief(path:HTMLElement,from:string,to:string,move:boolean,prefix:string) {
  const canvas=document.createElement('canvas').getContext('2d')!
  const [source,target]=path.querySelectorAll('bdi')
  function measure(el:HTMLElement) {
    const style=getComputedStyle(el)
    const font=style.fontWeight+' '+style.fontSize+' '+style.fontFamily
    return (text:string)=>{
      canvas.font=font
      return canvas.measureText(text).width
    }
  }
  const left=measure(source), right=measure(target)
  const width=path.clientWidth-4
  const split=new Intl.Segmenter(undefined,{granularity:'grapheme'})
  const parts=(name:string)=>Array.from(split.segment(name),s=>s.segment)
  function shorten(name:string,size:typeof left,room:number,difference?:number) {
    if (size(name)<=room) return name
    const letters=parts(name)
    for (let n=letters.length-1;n>=2;n--) {
      const head=Math.ceil(n/2), tail=letters.length-Math.floor(n/2)
      const middle=difference!==undefined && difference>=head && difference<tail
        ? letters[difference]+'…' : ''
      const candidate=letters.slice(0,head).join('')+'…'+middle+letters.slice(tail).join('')
      if (size(candidate)<=room) return candidate
    }
    return ''
  }
  const pair=width-26
  const a=Math.max(pair/2,pair-right(to))
  const b=Math.max(pair/2,pair-left(from))
  if (move && from!==to) {
    let start=shorten(from,left,a), end=shorten(to,right,b)
    if (start===end) {
      const dest=parts(to)
      const diff=parts(from).findIndex((letter,i)=>letter!==dest[i])
      start=shorten(from,left,a,diff)
      end=shorten(to,right,b,diff)
    }
    if (start && end && start!==end) return {start,end}
  }
  return {start:'',end:shorten(to,right,width-left(prefix)-8)}
}

export function useOrganizerLayout(fields:HTMLElement|null,from:string,to:string,move:boolean,prefix:string) {
  const [layout,setLayout]=useState({whole:false,summary:null as ReturnType<typeof brief>|null})
  useLayoutEffect(()=>{
    if (!fields) return
    const dialog=fields.closest<HTMLElement>('.collection-dialog')!
    const result=dialog.querySelector<HTMLElement>('.relation-result')!
    const path=result.querySelector<HTMLElement>('.relation-path')!
    function fit() {
      // The full path stays measurable at the same width even when folded.
      // Determine both layouts from that one measurement, without resizing
      // or remounting the focused controls to try out alternatives.
      const available=parseFloat(getComputedStyle(dialog).maxHeight)-dialog.clientTop*2
        -dialog.querySelector('.collection-title')!.clientHeight
        -dialog.querySelector('.collection-footer')!.clientHeight
        -2*parseFloat(getComputedStyle(result).paddingTop)
      const line=parseFloat(getComputedStyle(result).lineHeight)
      const reading=dialog.querySelector('summary')!.offsetHeight+2*(line+8)+8
      const full=path.offsetHeight+4+line
      const compact=line+28
      const summary=available-full<reading && path.offsetHeight>40 ? brief(path,from,to,move,prefix) : null
      setLayout({summary,whole:available-(summary?compact:full)<reading})
    }
    fit()
    document.fonts.addEventListener('loadingdone',fit)
    window.addEventListener('resize',fit)
    return ()=>{
      document.fonts.removeEventListener('loadingdone',fit)
      window.removeEventListener('resize',fit)
    }
  },[fields,from,to,move,prefix])
  return layout
}
