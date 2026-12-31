import { normalize } from '../../packages/ui/collectionIcons'
import { clean, splitTags, tagError } from '../../packages/ui/tagInput'
import type { CaptureForm } from './CaptureDetails'

export { clean, splitTags, tagError }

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
