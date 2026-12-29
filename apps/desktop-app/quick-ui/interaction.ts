import { edit, read, send } from './bridge'

export const find=(selector:string)=>document.querySelector<HTMLElement>(selector)
export const all=(selector:string)=>Array.from(document.querySelectorAll<HTMLElement>(selector))

export function focusField(field:string) {
  const alias:Record<string,string>={tagInput:'tags',retry:'save',check:'save'}
  let node=document.getElementById(alias[field] || field)
  if (field==='group') node=find('.groups button:enabled')
  if (field==='chip') node=find('.tag-editor-box button:enabled')
  if (field==='suggest') node=find('.suggestions button:enabled')
  node?.focus({preventScroll:true})
  if (node instanceof HTMLTextAreaElement || (node instanceof HTMLInputElement && node.type==='text')) {
    node.setSelectionRange(node.value.length,node.value.length)
    if (node instanceof HTMLTextAreaElement) node.scrollTop=node.scrollHeight
  }
  revealField()
}

export function revealField() {
  const active=document.activeElement
  const viewport=find('.viewport')
  if (!active || !viewport?.contains(active)) return
  const end=active.id==='tags' ? find('.suggestions button') ?? active : active
  const {top,bottom}=viewport.getBoundingClientRect()
  const offset=active.getBoundingClientRect().top-top-6
  const extra=end.getBoundingClientRect().bottom-bottom+6
  if (offset<0) viewport.scrollTop+=offset
  else if (extra>0) viewport.scrollTop+=Math.min(extra,offset)
}

let composing=false
document.addEventListener('compositionstart',()=>{ composing=true })
document.addEventListener('compositionend',()=>{ composing=false })

document.addEventListener('keydown',event=>{
  const s=read()
  const target=document.activeElement
  if (!s || !target || composing || event.isComposing || event.keyCode===229 || event.defaultPrevented) return
  const {key,shiftKey,ctrlKey}=event
  if (event.repeat && (key==='Escape' || key==='Enter')) {
    event.preventDefault()
    return
  }
  if (key==='Enter' && (ctrlKey || event.altKey || event.metaKey)) {
    event.preventDefault()
    if (ctrlKey && !shiftKey && !event.altKey && !event.metaKey && !s.writing && !s.confirming &&
        target instanceof HTMLTextAreaElement) {
      target.setRangeText('\n',target.selectionStart,target.selectionEnd,'end')
      edit('note',target.value)
    }
    return
  }
  if (key==='Escape') {
    event.preventDefault()
    if (s.confirming) send({type:'cancel-clear'})
    else if (s.expanded && !s.writing) send({type:'expand',field:s.expanded})
    else send({type:'hide'})
    return
  }
  if (key==='Tab') {
    event.preventDefault()
    const ring=all('input:enabled,textarea:enabled,button:enabled')
      .filter(el=>el.tabIndex>=0 && !el.closest('[inert]') && el.getClientRects().length>0)
    const index=ring.findIndex(el=>el===target)
    ring[(index+(shiftKey?-1:1)+ring.length)%ring.length]?.focus()
    revealField()
    return
  }
  if (s.confirming) {
    if (key==='Enter' && target instanceof HTMLButtonElement) {
      event.preventDefault()
      target.click()
    }
    return
  }
  if (s.writing) return
  if (target.id==='tags' && target instanceof HTMLInputElement) {
    if (key==='Backspace' && !target.value && !event.repeat) {
      event.preventDefault()
      all('.tag-editor-box button:enabled').at(-1)?.click()
    } else if (['Enter',',','，',';','；','、'].includes(key)) {
      event.preventDefault()
      const selected=find('.suggestions [aria-pressed=true]')
      if (selected) selected.click()
      else send({type:'accept',value:target.value})
    }
    return
  }
  if (key!=='Enter') return
  event.preventDefault()
  if (target.id==='filter' && target instanceof HTMLInputElement) {
    send({type:'pick',value:target.value})
  } else if (target instanceof HTMLButtonElement && (!shiftKey || target.closest('.groups,.suggestions,.tag-editor-box'))) {
    target.click()
  } else {
    send({type:'submit',shift:shiftKey})
  }
})

let height=0
export function measure() {
  const content=find('.content')
  if (!content) return
  const notice=find('main > .notice')
  const gap=notice ? notice.offsetHeight+parseFloat(getComputedStyle(notice).marginBottom) : 0
  const next=content.offsetHeight+find('header')!.offsetHeight+find('main > footer')!.offsetHeight+gap+2
  if (next!==height) {
    height=next
    send({type:'resize',height})
  }
}
