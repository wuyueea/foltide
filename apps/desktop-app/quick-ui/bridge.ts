import type { IconId } from '../../../packages/ui/collectionIcons'
import type { Locale } from '../../../packages/ui/i18n'

export type Field = 'url' | 'title' | 'note' | 'sourceName' | 'sourceUrl' | 'filter' | 'tagInput'
type Named = {id:string, name:string}
export type State = Record<Field,string> & {
  seq:number, expanded:string, theme:'light'|'dark', mode:string, message:string,
  locale:Locale, iconState:'idle'|'fetching'|'updated'|'retry',
  site:string, siteColor:number, image:string|null, iconError:string,
  urlError:string, sourceError:string, filterError:string, tagError:string,
  readOnlyTitle:string|null, maxHeight:number, visible:boolean, draft:boolean,
  pending:boolean, pendingUrl:string|null, writing:boolean, confirming:boolean, inbox:boolean,
  originalInbox:boolean, existing:boolean, occupied:boolean, showBody:boolean, openLibrary:boolean,
  iconEnabled:boolean, saveEnabled:boolean, compact:boolean, checkingResult:boolean,
  collections:(Named & {icon:IconId|null, color:string|null})[], tags:Named[],
  selectedGroups:Record<string,string>, selectedTags:Record<string,string>,
  originalGroups:string[], originalTags:string[], newGroups:string[], newTags:string[],
  collectionNames:string[], tagNames:string[]
}

export type Command = {
  type:'inspect'|'key'|'wheel'|'focus', focus?:string, key?:string, value?:string,
  repeat?:boolean, composing?:boolean
}

type Incoming = {type:'state', state:State, focus?:string} | {type:'control', id:number, command:Command}
type Action =
  | {type:'ready'|'drag'|'hide'|'ask-clear'|'clear'|'cancel-clear'|'inbox'|'open-library'|'icon'}
  | {type:'submit', shift?:boolean}
  | {type:'edit', field:Field, value:string, seq:number}
  | {type:'expand', field:string}
  | {type:'pick'|'accept', value:string}
  | {type:'toggle'|'remove', field:'collection'|'tag', value:string}
  | {type:'resize', height:number}
  | {type:'report', id:number, ui:object, focus:string}

type WebView = {
  postMessage(message:Action & {seq?:number}):void
  addEventListener(type:'message', listener:(event:MessageEvent<Incoming>)=>void):void
}
const view = (window as Window & {chrome?:{webview?:WebView}}).chrome?.webview
export function send(action:Action) {
  if (action.type==='submit') {
    if (snapshot.writing || snapshot.confirming) return
    // Close the gap before WebView2 delivers the native writing snapshot.
    // An acknowledgment for an earlier keystroke must not unlock the form.
    submitting=++seq
    snapshot={...snapshot,writing:true,saveEnabled:false}
    changed?.()
    view?.postMessage({...action,seq})
  } else view?.postMessage(action)
}
export const listen = (receive:(message:Incoming)=>void)=>{
  view?.addEventListener('message',event=>receive(event.data))
  send({type:'ready'})
}

// The shell owns the draft. Preserve only edits the shell hasn't seen yet,
// per field, so a late lookup or theme refresh cannot rewind the caret.
let seq=0, submitting=0
const pending = new Map<Field,{seq:number,value:string}>()
let snapshot:State
let changed:()=>void
export const read = ()=>snapshot
export function subscribe(onChange:()=>void) {
  changed=onChange
  return ()=>{ changed=()=>{} }
}
export function apply(state:State) {
  seq=Math.max(seq,state.seq)
  snapshot={...state}
  if (state.seq>=submitting) submitting=0
  else Object.assign(snapshot,{writing:true,saveEnabled:false})
  for (const [field,edit] of pending) {
    if (edit.seq<=state.seq) pending.delete(field)
    else snapshot[field]=edit.value
  }
  changed?.()
}
export function edit(field:Field,value:string) {
  if (snapshot.writing || snapshot.confirming) return
  pending.set(field,{seq:++seq,value})
  snapshot={...snapshot,[field]:value}
  changed()
  send({type:'edit',field,value,seq})
}
