import type {Locale} from '../../packages/ui/i18n'
import {messages, useMessages} from './messages'
import { useLayoutEffect, useRef, useState } from 'react'
import { address, sameAddress } from '../../packages/ui/address'
import { confirmLinks, linkForm, removeUnavailable, reviseLinks, sameLinks, tagConflict, type Links, type Picks, type Reconciled } from './detailLinks'
import { normalizeCaptureTags, tagError } from './tagInput'
import type { CaptureForm } from './CaptureDetails'
import type { Confirmation, Relations } from './organization'

export function labels(locale:Locale) {
  const {title,url,description,note,sourceName,sourceUrl}=messages(locale)
  return {title,url,description,note,sourceName,sourceUrl}
}
export const fields=['title','url','description','note','sourceName','sourceUrl'] as const
export type Field=typeof fields[number]
type PartialFields<T> = Partial<Record<Field,T>>
export type Item = Record<Field,string> & {
  id:string, created:string, version:number, versions:Record<Field,number>,
}
type Command = {id:string, op:string, versions:PartialFields<number>, values:PartialFields<string>, links?:Links}
export function matches(a:Command,b:Command) {
  return a.id===b.id && sameLinks(a.links,b.links) && Object.keys(a.versions).length===Object.keys(b.versions).length &&
    Object.keys(a.values).length===Object.keys(b.values).length &&
    fields.every(f=>a.versions[f]===b.versions[f] && a.values[f]===b.values[f])
}
type Cursor = {field:Field, start:number, end:number, direction?:'forward'|'backward'|'none'}
export type Draft = Picks & {
  linkError?:{message?:string,checkTags?:boolean}
  reconciled?:Reconciled
  id:string, values:Record<Field,string>, base:Item, fields:Field[],
  status:'editing'|'saving'|'failed'|'unknown'|'conflict'|'invalid',
  errors:PartialFields<string>, conflicts:Field[], choices:PartialFields<'saved'|'mine'>,
  dirty:boolean, cursor?:Cursor, focus?:{field:Field},
  command?:Command,
  checking?:Draft['status'],retryAllowed?:boolean,receipt?:Item,
  rejected?:{field:Field,message:string,duplicate?:string,duplicateDeleted?:boolean},
  seen:PartialFields<number>,
}

type Options = {
  items:Item[]|undefined,
  scope:string,
  request:(path:string,body?:object)=>Promise<Response>,
  reload:(confirmation?:Confirmation)=>Promise<Item[]|undefined>,
  relations:Relations,
  latestRelations:()=>Relations,
}

function draft(base:Item):Draft {
  return {id:base.id,base,values:{...base},fields:[],status:'editing',errors:{},conflicts:[],choices:{},seen:{},dirty:false}
}

function submittedValue(d:Draft,f:Field) {
  if (d.conflicts.includes(f)) return d.values[f]
  if (d.fields.includes(f)) return d.command?.values[f] ?? d.base[f]
  return d.base[f]
}

export function unsubmitted(d:Draft) {
  return fields.filter(f=>d.choices[f] || d.values[f]!==submittedValue(d,f))
}

export function submittedLinks(d:Draft) {
  return d.reconciled ? d.reconciled.links : d.command?.links
}

function linkWarning(removed:string[],links:Links|undefined,relations:Relations,locale:Locale) {
  const m=messages(locale)
  const message = removed.length ? removed.join(m.separator)+m.changesDropped : undefined
  const checkTags = !!tagConflict(links,relations,locale)
  return message || checkTags ? {message,checkTags} : undefined
}

function modified(d:Draft) {
  return !!unsubmitted(d).length || !sameLinks(d.links,submittedLinks(d)) || !!d.tagInput?.trim()
}

function conflict(d:Draft,item:Item,conflicts:Field[]):Draft {
  const choices = {...d.choices}
  for (const f of conflicts) if (item.versions[f]!==d.seen[f]) delete choices[f]
  const first = conflicts.find(f=>!choices[f])
  return {...d,status:'conflict',choices,conflicts,dirty:modified({...d,choices,conflicts}),
    focus:first && {field:first}}
}

function sync(d:Draft,item:Item,composing?:Field):Draft {
  if (d.status==='saving' || d.status==='unknown') return d
  const values = {...d.values}
  const base = {...d.base,versions:{...d.base.versions}}
  const choices = {...d.choices}
  let changed = false
  for (const f of fields) {
    if (d.choices[f] && d.seen[f]!==item.versions[f]) {
      delete choices[f]
      changed = true
    }
    if (f!==composing && !d.fields.includes(f) && values[f]===base[f] && item.versions[f]>base.versions[f]) {
      values[f] = base[f] = item[f]
      base.versions[f] = item.versions[f]
      changed = true
    }
  }
  if (!changed) return d
  const dirty = modified({...d,base,values,choices})
  return {...d,base,values,choices,dirty}
}

export function validate(field:Field,value:string,locale:Locale='zh-CN') {
  const m=messages(locale)
  if (value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)) return m.invalidChars
  if (field==='title' && !/[^\s\p{C}\p{M}\p{Default_Ignorable_Code_Point}]/u.test(value)) return m.needTitle
  if ((field==='url' || field==='sourceUrl' && value) && !address(value)) {
    return m.invalidUrl
  }
}

type Snapshot = {command:Command,status:Draft['status'],before:PartialFields<string>,invalid?:Field,reconciled?:Reconciled,
  duplicate?:string,compared:PartialFields<string>}
function snapshot(d:Draft):Snapshot[] {
  if (!d.command) return []
  const before:PartialFields<string> = {}
  for (const f of d.fields) before[f]=d.base[f]
  const compared:PartialFields<string> = {}
  for (const f of d.conflicts) compared[f]=d.values[f]
  // Another entry can finish and flush the cache during this read-only check.
  return [{command:d.command,status:d.checking ?? d.status,before,invalid:d.rejected?.field,
    duplicate:d.rejected?.duplicate,compared,reconciled:d.reconciled}]
}

export function useEditing({request,reload,scope,items,relations,latestRelations}:Options) {
  const m=useMessages()
  const state = useRef<Record<string,Draft>>({})
  const [drafts,setDrafts] = useState(state.current)
  const composingField = useRef<{id:string,field:Field}|undefined>(undefined)
  const [cacheFailure,setCacheFailure] = useState(false)
  const unmatched = useRef<Map<string,Snapshot> | undefined>(undefined)
  const [missing,setMissing] = useState(0)
  const key = 'foltide.edits.'+scope
  function update(id:string,next?:Draft,persist=false) {
    const result = {...state.current}
    if (next) result[id] = next
    else delete result[id]
    state.current = result
    setDrafts(result)
    if (persist) {
      try {
        if (!scope) throw Error()
        // A partial list must not let another edit's completion erase a missing submission.
        const snapshots = [...(unmatched.current?.values() ?? []),...Object.values(result).flatMap(snapshot)]
        if (snapshots.length) sessionStorage.setItem(key,JSON.stringify(snapshots))
        else sessionStorage.removeItem(key)
        setCacheFailure(false)
      } catch { setCacheFailure(true) }
    }
  }
  useLayoutEffect(()=>{
    if (!items || !scope) return
    try {
      if (!unmatched.current) {
        const cached:Snapshot[] = JSON.parse(sessionStorage.getItem(key) ?? '[]')
        unmatched.current = new Map(cached.map(entry=>[entry.command.op,entry]))
      }
      for (const {command,status,before,invalid,compared,duplicate,reconciled} of unmatched.current.values()) {
        const item = items.find(row=>row.id===command.id)
        if (!item) continue
        const base = {...item,...before,versions:{...item.versions,...command.versions}}
        const previous = items.find(row=>row.id===duplicate)
        const message = previous ? m.fmt(m.previousOwner,{name:previous.title}) : m.previousFailed
        const submitted = {...draft(base),command,reconciled,links:reconciled ? reconciled.links : command.links,
          values:{...base,...compared,...command.values},
          conflicts:fields.filter(f=>compared[f]!==undefined),
          rejected:invalid ? {field:invalid,message,duplicate} : undefined,
          fields:fields.filter(f=>command.versions[f]!==undefined)}
        unmatched.current.delete(command.op)
        void send(submitted,command,true,status)
      }
      setMissing(unmatched.current.size)
    } catch { setCacheFailure(true) }
  },[items,scope])
  useLayoutEffect(()=>{
    const active = composingField.current
    for (const d of Object.values(state.current)) {
      const item = items?.find(row=>row.id===d.id)
      if (!item) continue
      const next = sync(d,item,active?.id===d.id ? active.field : undefined)
      if (d!==next) update(d.id,next)
    }
  },[items])
  function begin(item:Item) {
    if (!state.current[item.id]) update(item.id,draft(item))
  }
  function composing(id:string,field:Field,active:boolean) {
    composingField.current = active ? {id,field} : undefined
  }
  function change(id:string,field:Field,value:string) {
    const d = state.current[id]
    if (!d || field==='description' || d.status==='saving' || d.status==='unknown' || d.conflicts.includes(field)) return
    const values = {...d.values,[field]:value}
    const dirty = modified({...d,values})
    const errors = {...d.errors}
    delete errors[field]
    update(id,{...d,values,dirty,errors})
  }
  function changeLinks(id:string,change:Partial<CaptureForm>) {
    const d = state.current[id]
    if (!d || d.status==='saving' || d.status==='unknown') return
    const picks = reviseLinks(id,d,{...linkForm(id,d,relations),...change},relations)
    const next = {...d,...picks}
    update(id,{...next,dirty:modified(next)})
  }
  function choose(id:string,f:Field,choice:'saved'|'mine',version:number) {
    const d = state.current[id]
    const current = items?.find(row=>row.id===id)
    if (d?.status!=='conflict' || !d.conflicts.includes(f) || current?.versions[f]!==version) return
    update(id,{...d,choices:{...d.choices,[f]:choice},seen:{...d.seen,[f]:version},dirty:true})
  }
  function remember(id:string,field:Field,start:number,end:number,direction?:Cursor['direction']) {
    const d = state.current[id]
    if (d) update(id,{...d,cursor:{field,start,end,direction}})
  }
  async function submit(id:string) {
    let d = state.current[id]
    if (!d || d.status==='saving' || composingField.current?.id===id) return false
    if (d.status==='unknown' && d.command) {
      if (d.receipt) return readSaved(d,d.command,d.receipt)
      return send(d,d.command,!d.retryAllowed,d.checking ?? d.status)
    }
    const current = items?.find(row=>row.id===id)
    if (!current) return false
    if (d.tagInput?.trim()) {
      if (tagError(d.tagInput)) {
        document.getElementById('edit-tags')?.focus()
        return false
      }
      changeLinks(id,normalizeCaptureTags(linkForm(id,d,relations),relations.tags))
      d = state.current[id]
    }
    // Another list read may have renamed a selected tag while the editor
    // was open. Do not send a stale name alongside a newly entered one.
    if (d.links) {
      const latest = latestRelations()
      const stale = removeUnavailable(id,d.links,relations,latest,undefined,m.locale)
      const links = stale ? stale.links : d.links
      const linkError = linkWarning(stale?.removed ?? [],links,latest,m.locale)
      if (linkError) {
        const next = {...d,links,linkError}
        update(id,{...next,dirty:modified(next)})
        return false
      }
    }
    const missing = d.conflicts.find(f=>!d.choices[f] || d.seen[f]!==current.versions[f])
    if (missing) {
      update(id,conflict(d,current,d.conflicts))
      return false
    }
    // .NET Trim includes U+0085. Normalize before computing changes and recording the command.
    const values = {...d.values,title:d.values.title.replace(/^[\s\u0085]+|[\s\u0085]+$/gu,'')}
    const base = {...d.base,versions:{...d.base.versions}}
    for (const f of d.conflicts) {
      base[f] = current[f]
      base.versions[f] = current.versions[f]
    }
    const changes = fields.filter(f=>d.conflicts.includes(f) || values[f]!==base[f] ||
      d.command?.versions[f]!==undefined && d.command.values[f]===undefined)
    if (!changes.length && !d.links) {
      if (d.command) {
        const field = d.rejected?.field ?? d.fields[0] ?? 'title'
        update(id,{...d,focus:{field},errors:{[field]:m.noChanges}})
        return false
      }
      update(id)
      return true
    }
    const cmd:Command = {id,op:crypto.randomUUID(),versions:{},values:{},links:d.links}
    const errors:Draft['errors'] = {}
    for (const f of changes) {
      cmd.versions[f] = base.versions[f]
      if (d.choices[f]==='saved' || base[f]===values[f]) continue
      cmd.values[f] = values[f]
      const message = validate(f,values[f],m.locale)
      if (message) errors[f]=message
    }
    if (new TextEncoder().encode(JSON.stringify(cmd)).length>64*1024) {
      const largest = changes.reduce<Field>((a,b)=>values[a].length>values[b].length ? a : b,'title')
      errors[largest]=m.tooLong
    }
    const first = fields.find(f=>errors[f])
    if (first) {
      update(id,{...d,errors,focus:{field:first}})
      return false
    }
    if (d.command && matches(d.command,cmd)) cmd.op=d.command.op
    return send({...d,base,command:cmd,fields:changes,dirty:false,values,errors,rejected:undefined,reconciled:undefined},cmd,false,d.status)
  }
  async function send(submitted:Draft,cmd:Command,checkOnly:boolean,previous:Draft['status']) {
    submitted = {...submitted,checking:undefined,retryAllowed:false,receipt:undefined,linkError:undefined}
    const {id,base,fields:changes} = submitted
    // A definite refusal reopens the submitted result of the comparison, never discarded text.
    const editable = {...submitted,values:{...base,...cmd.values},conflicts:[],choices:{},seen:{}}
    function stale(links:Links,verified:boolean) {
      const latest = latestRelations()
      const reconciled = verified ? removeUnavailable(id,links,relations,latest,submitted.reconciled,m.locale) : submitted.reconciled
      const remaining = reconciled ? reconciled.links : links
      const empty = !remaining && !changes.length
      const linkError = linkWarning(reconciled?.removed ?? [],remaining,latest,m.locale) ??
        {message:m.linksChanged}
      update(id,{...editable,status:empty?'editing':'invalid',linkError,links:remaining,
        reconciled,command:empty ? undefined : cmd,checking:undefined},true)
      return false
    }
    function reject(field:Field,message:string,duplicate?:string,duplicateDeleted=false) {
      update(id,{...editable,status:'invalid',rejected:{field,message,duplicate,duplicateDeleted},errors:{[field]:message},
        focus:{field}},true)
      return false
    }
    update(id,{...submitted,status:'saving',checking:checkOnly ? previous : undefined},!checkOnly)
    try {
      const response = await request(checkOnly ? 'check-edit' : 'edit',cmd)
      if (checkOnly && response.status===404 && previous==='failed') {
        update(id,{...editable,status:'failed'},true)
        return false
      }
      if (checkOnly && response.status===404 && previous==='invalid' && !submitted.rejected && cmd.links) {
        return stale(cmd.links,latestRelations().groups.has(id))
      }
      if (checkOnly && response.status===404 && previous==='invalid' && submitted.rejected) {
        return reject(submitted.rejected.field,submitted.rejected.message,submitted.rejected.duplicate,submitted.rejected.duplicateDeleted)
      }
      if (checkOnly && response.status===404 && previous==='conflict') {
        const current = items?.find(row=>row.id===id)
        if (!current) throw Error()
        update(id,conflict(submitted,current,changes.filter(f=>submitted.conflicts.includes(f) ||
          current.versions[f]!==cmd.versions[f])),true)
        return false
      }
      // A read-only miss may unlock a separate, explicit retry of this exact
      // command. It cannot unlock the fields or prove a write never happened.
      if (checkOnly && response.status===404) {
        update(id,{...submitted,status:'unknown',retryAllowed:true},true)
        return false
      }
      // Only an edit attempt can give a new, definite refusal. A failed lookup cannot.
      if (checkOnly && response.status!==200) throw Error()
      const result = await response.json()
      if (!checkOnly && response.status===503 && result.state==='not-saved' && previous!=='unknown') {
        update(id,{...editable,status:'failed'},true)
        return false
      }
      if (result.op!==cmd.op || result.command?.op!==cmd.op || !matches(cmd,result.command)) throw Error()
      if (response.status===409 && result.state==='ambiguous-address' && cmd.values.url)
        return reject('url',m.ambiguous)
      const receipt:Item = result.item
      if (response.status===409 && result.state==='duplicate' && cmd.values.url &&
          receipt.id && receipt.id!==id && receipt.title && sameAddress(cmd.values.url,receipt.url)) {
        // Only unlock after an independent read confirms the submitted URL belongs to this other ID.
        const rows = await reload()
        const target = rows?.find(row=>row.id===id)
        const owner = rows?.find(row=>row.id===receipt.id)
        if (target && target.created===base.created && (!owner || owner.id!==receipt.id)) {
          try {
            const recycle=await request('recycle-bin')
            if (recycle.ok) {
              const deleted=(await recycle.json()).resources?.find((item:{id:string,url:string,title:string,created:string,version:number,versions:{url:number}})=>
                item.id===receipt.id && sameAddress(cmd.values.url!, item.url))
              if (deleted && target.versions.url===cmd.versions.url && deleted.created===receipt.created &&
                  deleted.url===receipt.url && deleted.versions.url===receipt.versions.url && Number.isInteger(receipt.version) &&
                  receipt.version>=receipt.versions.url && deleted.version>=receipt.version)
                return reject('url',m.fmt(m.deletedOwner,{name:deleted.title}),deleted.id,true)
            }
          } catch { /* Keep the original unknown-result protection. */ }
        }
        if (!target || target.created!==base.created || target.versions.url!==cmd.versions.url ||
            !owner || owner.created!==receipt.created || owner.url!==receipt.url ||
            owner.versions.url!==receipt.versions.url || !Number.isInteger(receipt.version) ||
            receipt.version<receipt.versions.url || owner.version<receipt.version) throw Error()
        return reject('url',m.fmt(m.owner,{name:owner.title}),owner.id)
      }
      if (response.status===400 && result.state==='invalid' && changes.includes(result.field)) {
        return reject(result.field,m.invalidContent)
      }
      if (receipt.id!==id || receipt.created!==base.created) throw Error()
      if (cmd.links && response.status===409 && result.state==='stale') {
        const current = (await reload())?.find(row=>row.id===id)
        return stale(cmd.links,!!current && current.created===base.created && current.version>=receipt.version)
      }
      if (response.status===409 && result.state==='conflict') {
        const current = (await reload())?.find(row=>row.id===id)
        if (!current || current.version<receipt.version) throw Error()
        const conflicts = changes.filter(f=>submitted.conflicts.includes(f) ||
          current.versions[f]!==cmd.versions[f])
        if (!conflicts.length) throw Error()
        update(id,conflict(submitted,current,conflicts),true)
        return false
      }
      if (response.status===200 &&
          result.changed===Object.keys(cmd.values).length && changes.every(f=>cmd.values[f]===undefined ?
            receipt.versions[f]===cmd.versions[f] :
            receipt[f]===cmd.values[f] && receipt.versions[f]===cmd.versions[f]!+1)) {
        return readSaved(submitted,cmd,receipt)
      }
    } catch { /* A missing response cannot rule out a commit. */ }
    // A cancelled read-only check must not erase an already verified refusal
    // from the snapshot. Keep the controls locked until the next check succeeds.
    const checking = checkOnly && previous==='invalid' && submitted.rejected ? previous : undefined
    update(id,{...submitted,status:'unknown',checking},true)
    return false
  }
  // The receipt already proves the write. Retry only the list read, including
  // the per-field comparison against updates made after this operation.
  async function readSaved(submitted:Draft,cmd:Command,receipt:Item) {
    const {id,fields:changes} = submitted
    update(id,{...submitted,status:'saving',receipt})
    try {
      const current = (await reload(confirmLinks(id,cmd.links)))?.find(row=>row.id===id)
      if (!current || current.created!==receipt.created || current.version<receipt.version ||
          !fields.every(f=>current.versions[f]>receipt.versions[f] ||
            current.versions[f]===receipt.versions[f] && current[f]===receipt[f])) throw Error()
      // A genuine receipt may predate a later write. Only superseded fields need review.
      const stale = changes.filter(f=>current.versions[f]>receipt.versions[f])
      if (stale.length) {
        const values = {...current}
        for (const f of stale) values[f]=receipt[f]
        update(id,conflict({...draft(current),values,fields:stale,command:cmd},current,stale),true)
        return false
      }
      update(id,undefined,true)
      return true
    } catch {
      update(id,{...submitted,status:'unknown',receipt},true)
      return false
    }
  }
  function cancel(id:string) {
    const d = state.current[id]
    if (d?.status==='editing') update(id)
    else if (d?.command && d.dirty) {
      const values = {...d.values}
      for (const f of fields) values[f]=submittedValue(d,f)
      update(id,{...d,values,links:submittedLinks(d),tagInput:'',dirty:false,choices:{},seen:{},errors:d.rejected ? {[d.rejected.field]:d.rejected.message} : {}})
    }
  }
  function discard(id:string) {
    const d = state.current[id]
    if (d?.status==='failed' || d?.status==='invalid') update(id,undefined,true)
  }
  function leave(id:string) {
    const d = state.current[id]
    if (d?.status!=='editing') return
    if (!d.dirty) update(id)
  }
  return {
    drafts,begin,change,changeLinks,remember,composing,submit,cancel,leave,
    pending:Object.values(drafts).filter(d=>d.status!=='editing' && d.status!=='saving'),
    dirty:(id:string)=>!!state.current[id]?.dirty,
    cacheFailure,discard,choose,missing,
  }
}
