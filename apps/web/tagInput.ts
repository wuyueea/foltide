import { normalize } from '../../packages/ui/collectionIcons'
import type { CaptureForm } from './CaptureDetails'

export const splitTags = /[,，;；、\r\n\t]+/
export const clean = (name:string)=>name.replaceAll('\u200b','').trim().replace(/^(?:[#＃]\s*)+/u,'')
export function tagError(value:string) {
  const names = value.split(splitTags).map(clean).filter(Boolean)
  if (!names.length || names.some(name=>!/[^\s\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u.test(normalize(name)) ||
    /[\p{Cc}\uD800-\uDFFF]/u.test(name))) return '请输入有效的标签名称'
  if (names.some(name=>Array.from(name).length>40)) return '标签最多 40 个字符'
}

export function normalizeCaptureTags(form:CaptureForm,tags:{id:string,name:string}[]):CaptureForm {
  if (!form.tagInput.trim() || tagError(form.tagInput)) return form
  const ids = [...form.tags], newTags = [...form.newTags]
  const known = new Map(tags.map(tag=>[normalize(tag.name),tag.id]))
  const used = new Set(newTags.map(normalize))
  for (const name of form.tagInput.split(splitTags).map(clean)) {
    const key = normalize(name)
    if (!key || used.has(key)) continue
    used.add(key)
    const id = known.get(key)
    if (!id) newTags.push(name)
    else if (!ids.includes(id)) ids.push(id)
  }
  return {...form,tags:ids,newTags,tagInput:''}
}
