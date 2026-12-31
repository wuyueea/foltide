import type {Locale} from '../../packages/ui/i18n'
import {messages} from './messages'
import type {CaptureForm} from './CaptureDetails'
import type {Confirmation, Relations} from './organization'
import {normalize} from '../../packages/ui/collectionIcons'

type Toggle = {active:boolean,edge:number}
type Link = Toggle & {id:string,version:number}
export type Links = {collections:Link[],tags:(Link & {name:string})[],inbox?:Toggle}
export type Picks = {links?:Links,tagInput?:string}
export type Reconciled = {links?:Links,removed:string[]}

// Only inspect editable choices against verified list data. Never rebase a
// choice on a new endpoint or edge version, or mutate a receipt check.
export function removeUnavailable(id:string,links:Links,known:Relations,current:Relations,prior?:Reconciled,locale:Locale='zh-CN'):Reconciled|undefined {
  const m=messages(locale)
  const source = prior ? prior.links : links
  if (!source) return prior
  const edge = (key:string)=>current.versions.get(JSON.stringify([id,key])) ?? 0
  const removed = [...(prior?.removed ?? [])]
  const collections = source.collections.filter(link=>{
    const group = current.collections.find(group=>group.id===link.id)
    if (group?.version===link.version && edge(link.id)===link.edge) return true
    const name = known.collections.find(group=>group.id===link.id)?.name
    removed.push((name ? m.fmt(m.namedCollection,{name}) : m.priorGroup)+(group ? m.changed : m.unavailable))
    return false
  })
  const tags = source.tags.filter(link=>{
    if (!link.version) return true
    const tag = current.tags.find(tag=>tag.id===link.id)
    if (tag?.version===link.version && tag.name===link.name && edge('tag:'+link.id)===link.edge) return true
    removed.push(m.fmt(m.namedTag,{name:link.name})+(tag ? m.changed : m.unavailable))
    return false
  })
  let inbox = source.inbox
  if (inbox && inbox.edge!==edge('inbox')) {
    removed.push(m.inboxChanged)
    inbox = undefined
  }
  if (!removed.length) return
  return {removed,links:collections.length || tags.length || inbox ? {collections,tags,inbox} : undefined}
}

export function tagConflict(links:Links|undefined,relations:Relations,locale:Locale='zh-CN') {
  const m=messages(locale)
  if (!links?.tags.length) return
  const names = new Set<string>()
  for (const tag of links.tags) {
    const key = normalize(tag.name)
    if (names.has(key) || !tag.version && relations.tags.some(item=>normalize(item.name)===key))
      return m.fmt(m.existingTag,{name:tag.name})
    names.add(key)
  }
}

export function sameLinks(a?:Links,b?:Links) {
  if (!a || !b) return !a && !b
  const same = (x:Link,y:Link)=>x.id===y.id && x.version===y.version && x.edge===y.edge && x.active===y.active
  return a.inbox?.active===b.inbox?.active && a.inbox?.edge===b.inbox?.edge &&
    a.collections.length===b.collections.length && a.collections.every((x,i)=>same(x,b.collections[i])) &&
    a.tags.length===b.tags.length && a.tags.every((x,i)=>same(x,b.tags[i]) && x.name===b.tags[i].name)
}

export function linkForm(id:string,picks:Picks,relations:Relations):CaptureForm {
  const {links,tagInput=''} = picks
  function selected(original:string[]=[],changes:Link[]=[]) {
    const result = new Set(original)
    for (const link of changes) {
      if (link.active && link.version) result.add(link.id)
      else result.delete(link.id)
    }
    return [...result]
  }
  return {values:{},tagInput,
    tags:selected(relations.resourceTags.get(id),links?.tags),
    newTags:links?.tags.filter(tag=>!tag.version).map(tag=>tag.name) ?? [],
    collections:selected(relations.groups.get(id),links?.collections),
    inbox:links?.inbox?.active ?? relations.inbox.has(id)}
}

// Keep the original edge and endpoint versions while a choice is pending.
// Unrelated list refreshes must never silently rebase a removal or a new tag.
export function reviseLinks(id:string,prior:Picks,form:CaptureForm,relations:Relations):Picks {
  const before = linkForm(id,prior,relations)
  const edge = (key:string)=>relations.versions.get(JSON.stringify([id,key])) ?? 0
  const collections = prior.links?.collections.filter(link=>link.active===form.collections.includes(link.id)) ?? []
  for (const group of relations.collections) {
    const active = form.collections.includes(group.id)
    if (active!==before.collections.includes(group.id) && active!==!!relations.groups.get(id)?.includes(group.id))
      collections.push({id:group.id,version:group.version,edge:edge(group.id),active})
  }
  const tags = prior.links?.tags.filter(link=>link.version ? link.active===form.tags.includes(link.id) :
    form.newTags.includes(link.name)) ?? []
  for (const tag of relations.tags) {
    const active = form.tags.includes(tag.id)
    if (active!==before.tags.includes(tag.id) && active!==!!relations.resourceTags.get(id)?.includes(tag.id))
      tags.push({id:tag.id,name:tag.name,version:tag.version,edge:edge('tag:'+tag.id),active})
  }
  for (const name of form.newTags) {
    if (!before.newTags.includes(name)) tags.push({id:crypto.randomUUID(),name,version:0,edge:0,active:true})
  }
  const inbox = form.inbox===before.inbox ? prior.links?.inbox :
    form.inbox!==relations.inbox.has(id) ? {active:form.inbox,edge:edge('inbox')} : undefined
  return {links:collections.length || tags.length || inbox ? {collections,tags,inbox} : undefined,tagInput:form.tagInput}
}

export function confirmLinks(resourceId:string,links?:Links):Confirmation|undefined {
  if (!links) return
  const change = (link:Toggle)=>({resourceId,version:link.edge+1,active:link.active})
  return {detailTargets:{collections:links.collections,tags:links.tags.map(tag=>({...tag,version:tag.version || 1}))},changes:[
    ...links.collections.map(link=>({...change(link),collectionId:link.id})),
    ...links.tags.map(link=>({...change(link),tagId:link.id})),
    ...(links.inbox ? [{...change(links.inbox),scope:'inbox' as const}] : []),
  ]}
}
