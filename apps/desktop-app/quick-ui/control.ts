import { read, send, type Command } from './bridge'
import { quickMessages } from './messages'
import { all, find, focusField, measure } from './interaction'

// Only the shell's isolated stdio harness requests this report. The keyboard
// path and focus ring are shared with the live WebView.
let remainder=0
function wheel(delta:number) {
  remainder+=delta
  const steps=Math.trunc(remainder/120)
  remainder-=steps*120
  const list=find('.groups')
  const inner=list && (steps>0 ? list.scrollTop>0 : list.scrollTop+list.clientHeight<list.scrollHeight-1)
  const target=inner ? list : find('.viewport')
  if (target) target.scrollTop-=steps*84
}

function pixel(...layers:HTMLElement[]) {
  const ctx=document.createElement('canvas').getContext('2d')!
  for (const node of layers) {
    ctx.fillStyle=getComputedStyle(node).backgroundColor
    ctx.fillRect(0,0,1,1)
  }
  return ctx.getImageData(0,0,1,1).data
}

export async function control(id:number,command:Command) {
  const pendingImage=document.querySelector<HTMLImageElement>('.site-slot img')
  if (command.type==='inspect' && pendingImage && !pendingImage.complete) {
    try { await pendingImage.decode() } catch { /* report a failed image as missing */ }
  }
  const state=read()
  if (!state.confirming && (command.type==='focus' || command.type==='key')) focusField(command.focus || 'url')
  if (command.type==='key' && command.key) {
    const key=command.key.split('+').at(-1)!
    const keys:Record<string,string>={Esc:'Escape',Down:'ArrowDown',Up:'ArrowUp'}
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{
      bubbles:true,cancelable:true,key:keys[key] || key,repeat:command.repeat,isComposing:command.composing,
      shiftKey:command.key.includes('Shift+'),ctrlKey:command.key.includes('Ctrl+'),
      altKey:command.key.includes('Alt+'),metaKey:command.key.includes('Meta+')
    }))
  }
  if (command.type==='wheel') wheel(Number(command.value))
  measure()
  const focused=document.activeElement?.id || ''
  const focus=focused!=='save' ? focused : state.pending?'check':state.mode==='failed'?'retry':'save'
  const viewport=find('.viewport')!
  const chip=find('.tag-editor-box button'),tag=find('#tags'),suggestion=find('.suggestions button')
  const image=document.querySelector<HTMLImageElement>('.site-slot img')
  const slot=find('.site-slot')!,slotStyle=getComputedStyle(slot),overlay=getComputedStyle(slot,'::after')
  const [red,,,alpha]=pixel(slot)
  const list=find('.groups'),veil=find('.veil'),icon=find('#getIcon')!
  const note=document.querySelector('textarea')
  const box=(node:HTMLElement|null)=>node?.getBoundingClientRect()
  const source=find('#sourceUrl')
  const error=find('#icon-error')
  const overflow=all('html,body,main,header,.viewport,.content,.fields,.address,footer,footer label,button,.veil section')
    .filter(node=>node.scrollWidth>node.clientWidth+1 ||
      (node.matches('button,header,footer,footer label') && node.scrollHeight>node.clientHeight+1))
    .map(node=>node.id || node.className || node.tagName)
  const ui={
    lang:document.documentElement.lang,text:document.body.innerText,overflow,iconState:state.iconState,
    labels:all('[title],[aria-label],[placeholder],[aria-description]').flatMap(node=>
      ['title','aria-label','placeholder','aria-description'].flatMap(name=>node.hasAttribute(name)?[node.getAttribute(name)]:[])),
    width:window.innerWidth,height:window.innerHeight,theme:document.documentElement.dataset.mode,
    header:find('header')!.offsetHeight,footer:find('main > footer')!.offsetHeight,
    contentEnabled:!viewport.closest('[inert]'),modalTitle:find('#modal-title')?.textContent??null,
    backdropWidth:veil?.offsetWidth??0,backdropRed:veil?pixel(find('main')!,veil)[0]:-1,
    sourceError:state.sourceError,sourceDescription:source?.getAttribute('aria-description') || quickMessages(state.locale).sourceUrl,
    urlError:state.urlError,noteSummary:find('#row-note span')?.textContent,
    // HTML textarea normalizes CRLF to LF. Report a position in the original draft.
    noteCaret:note ? (note.selectionStart===note.value.length ? state.note.length : note.selectionStart) : 0,
    noteEndVisible:!!note && note.scrollHeight-note.clientHeight-note.scrollTop<=1,
    chipHeight:chip?.offsetHeight??0,chipBottom:box(chip)?.bottom,tagTop:box(tag)?.top,tagBottom:box(tag)?.bottom,
    suggestion:suggestion?.textContent??null,suggestionTop:box(suggestion)?.top,suggestionBottom:box(suggestion)?.bottom,
    viewBottom:box(viewport)!.bottom,fieldHeight:find('.content')!.offsetHeight,
    icon:icon.textContent,iconEnabled:icon.matches(':enabled'),iconWidth:icon.offsetWidth,
    slotWidth:slot.offsetWidth,iconError:error?.textContent || '',hasImage:!!image?.naturalWidth,
    imageNaturalWidth:image?.naturalWidth??0,imageWidth:image?.offsetWidth??0,
    iconBacking:!alpha ? 'none' : red>170 ? 'light' : 'dark',
    iconFullBleed:slot.dataset.fullBleed,iconOverflow:slotStyle.overflow,iconRadius:slotStyle.borderRadius,
    iconPadding:slotStyle.padding,iconShadow:overlay.boxShadow,iconFrame:[overlay.width,overlay.height],
    inlineError:!!error && box(error)!.bottom<=box(find('#row-collections'))!.top,
    saveLabel:find('#save')!.textContent,saveEnabled:!!find('#save:enabled'),bodyScroll:viewport.scrollTop,groupScroll:list?.scrollTop??0,
    listHeight:list?.offsetHeight??0,groupOverflow:!!list && list.scrollHeight>list.clientHeight,
    groups:all('.groups button').map(el=>({
      text:el.querySelector('span')?.textContent,glyph:el.dataset.glyph,locked:el.matches(':disabled'),
      selected:el.getAttribute('aria-pressed')==='true',summary:el.querySelector('small')?.textContent || '',
      top:el.offsetTop-list!.offsetTop,left:el.offsetLeft-list!.offsetLeft,width:el.offsetWidth
    }))
  }
  send({type:'report',id,focus,ui})
}
