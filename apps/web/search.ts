import type {Locale} from '../../packages/ui/i18n'
import {messages} from './messages'
import { fields, labels, type Item } from './editing'
import { matchesFilters, type Query } from './Filters'
import type { Relations } from './organization'

function readable(text:string) {
  return text.replace(/(?:%[\da-f]{2})+/gi,encoded=>{
    try { return decodeURIComponent(encoded) } catch { return encoded }
  })
}

// Lowercasing can expand a character (İ → i plus a combining dot). Map
// the match back to original code points before cutting either edge.
function excerpt(value:string,folded:string,word:string) {
  const index = folded.indexOf(word)
  const points = Array.from(value)
  let offset = 0
  let at = 0
  while (offset<index) {
    const size = points[at].toLowerCase().length
    if (offset+size>index) break
    offset += size
    at++
  }
  const start = Math.max(0,at-(word.length>6 ? 0 : 3))
  const end = at+Math.min(word.length,32)+12
  return (start ? '…' : '')+points.slice(start,end).join('').replace(/\s+/g,' ')+(end<points.length ? '…' : '')
}

export function prepare(items:Item[],relations:Relations,collections:Record<string,{name:string}>,locale:Locale) {
  const m=messages(locale)
  const fieldNames=labels(locale)
  const {groups,inbox,pins,resourceTags} = relations
  const tagNames = new Map(relations.tags.map(tag=>[tag.id,tag.name]))
  return items.map(item=>{
    const row = {...item,host:item.url,summary:item.description,groups:groups.get(item.id) ?? [],
      tags:resourceTags.get(item.id) ?? [],
      inbox:inbox.has(item.id),pinned:pins.has(item.id)}
    const columns = fields.map(field=>{
      const value = item[field] ?? ''
      const decoded = field==='url' || field==='sourceUrl' ? readable(value) : value
      return {field:field as string,label:fieldNames[field],value,decoded,raw:value.toLowerCase(),text:decoded.toLowerCase()}
    })
    function addName(field:string,label:string,value:string) {
      const text = value.toLowerCase()
      columns.push({field,label,value,decoded:value,raw:text,text})
    }
    for (const id of row.groups) addName('collection',m.collection,collections[id].name)
    for (const id of row.tags) addName('tag',m.tag,tagNames.get(id)!)
    return {row,columns,position:pins.get(item.id)}
  })
}

type Entry = ReturnType<typeof prepare>[number]

export function inRange(row:Entry['row'],range?:string) {
  if (range?.startsWith('tag:')) return row.tags.includes(range.slice(4))
  if (range==='inbox') return row.inbox
  if (range==='pinned') return row.pinned
  return !range || range==='recent' || row.groups.includes(range)
}

// The host writes round-trip UTC timestamps. Preserve sub-millisecond digits.
export function newestFirst(a:Item,b:Item) {
  if (a.created!==b.created) return a.created>b.created ? -1 : 1
  return a.id===b.id ? 0 : a.id<b.id ? -1 : 1
}

// Jumping to a hidden edit or capture should only lift the restrictions
// that actually conceal that resource. Preserve the order of the chips.
export function retained(row:Entry['row'],filters:Query):Query {
  const tags = filters.tags?.filter(id=>row.tags.includes(id))
  const next = {...filters,tags:tags?.length ? tags : undefined}
  return Object.fromEntries(Object.entries(next).filter(([key,value])=>
    value && matchesFilters(row,{[key]:value})))
}

export function scoped(index:Entry[],range:string|undefined,filters:Query) {
  if (!range && !Object.values(filters).some(Boolean)) return index
  const visible = index.filter(({row})=>inRange(row,range) && matchesFilters(row,filters))
  return range==='pinned' ? visible.sort((a,b)=>a.position!-b.position!) : visible
}

export function search(items:ReturnType<typeof prepare>,query:string) {
  const terms = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))]
  const phrase = terms.join(' ')
  const preferred = /^https?:\/\//.test(phrase) ? 'url' : 'title'
  if (!terms.length) return items.map(item=>item.row)
  const matches = items.flatMap(({row,columns})=>{
    const includes = (h:typeof columns[number],word:string)=>h.raw.includes(word) || h.text.includes(word)
    if (!terms.every(word=>columns.some(h=>includes(h,word)))) return []
    const hits = columns.map(h=>({...h,words:terms.filter(word=>includes(h,word))}))
    const primary = hits.slice(0,2)
    const tier = primary.some(h=>h.raw===phrase || h.text===phrase) ? 1 :
      primary.some(h=>h.raw.startsWith(phrase) || h.text.startsWith(phrase)) ? 2 :
      terms.every(word=>primary.some(h=>h.words.includes(word))) ? 3 :
      primary.some(h=>h.words.length) ? 4 : 5
    const whole = Number(hits.some(h=>h.raw.includes(phrase) || h.text.includes(phrase)))
    const coverage = Math.max(...hits.map(h=>h.words.length))
    const priority = primary.find(h=>h.field===preferred)!.words.length
    if (tier<=3) return [{row,tier,whole,coverage,priority}]
    const extra = hits.slice(2).filter(h=>h.words.length)
    const needed = (word:string)=>!primary.some(h=>h.words.includes(word))
    const [clue] = extra.sort((a,b)=>b.words.filter(needed).length-a.words.filter(needed).length ||
      b.words.length-a.words.length)
    if (!clue) return [{row,tier,whole,coverage,priority}]
    const word = clue.words.find(needed) ?? clue.words[0]
    const raw = clue.raw.includes(word)
    // Notes remain searchable, but their text belongs only in details.
    const snippet = clue.field==='note' ? '' :
      raw ? excerpt(clue.value,clue.raw,word) : excerpt(clue.decoded,clue.text,word)
    const other = extra.find(h=>h.words.some(w=>needed(w) && !clue.words.includes(w)))
    const reason = [clue.label,snippet,other?.field!==clue.field && other?.label].filter(Boolean).join(' · ')
    return [{row:{...row,reason},tier,whole,coverage,priority}]
  })
  return matches.sort((a,b)=>a.tier-b.tier || b.whole-a.whole ||
    b.coverage-a.coverage || b.priority-a.priority).map(match=>match.row)
}
