import type { Locale } from '../../packages/ui/i18n'
import { captureFields, captureValues, type CaptureForm } from './CaptureDetails'
import { validNewTagState, type NewTagState } from './organization'

export type SupplementResult = 'saved'|'rejected'|'unknown'
export type Supplement = {label:(locale:Locale)=>string,run:(checkOnly:boolean)=>Promise<SupplementResult>,status?:SupplementResult}
export type StepRecord = {
  key:string,status?:SupplementResult,op?:string,sent?:Record<string,unknown>,tag?:NewTagState
}
export type CaptureProgress = {
  url:string,op:string,form:CaptureForm,target?:string,steps:StepRecord[]
}

const validOp = (value:unknown)=>typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
const unique = (items:string[])=>Array.isArray(items) && items.every(x=>typeof x==='string' && !!x) &&
  new Set(items).size===items.length

// Only a submitted form is recoverable. Keep tag names distinct from existing
// IDs even if the list now contains the results of an interrupted creation.
export function validProgress(progress:CaptureProgress,attempt:{url:string,op:string}) {
  const {form,target,steps} = progress
  if (progress.op!==attempt.op || progress.url!==attempt.url || !form?.values ||
      !Object.entries(form.values).every(([key,value])=>captureFields.some(field=>key===field) && typeof value==='string') ||
      typeof form.inbox!=='boolean' || typeof form.tagInput!=='string' ||
      !unique(form.collections) || !unique(form.tags) || !unique(form.newTags) ||
      Object.keys(captureValues(form).errors).length || !Array.isArray(steps) || !unique(steps.map(step=>step.key))) return false
  if (target===undefined) return !steps.length
  if (typeof target!=='string' || !target) return false
  return steps.every(({key,status,op,tag,sent})=>{
    if (!status || !['saved','unknown','rejected'].includes(status)) return false
    if (key==='edit') return !tag && !sent && validOp(op) && op!==attempt.op
    if (op) return false
    if (key.startsWith('new:')) return !sent && form.newTags.includes(key.slice(4)) && !!tag &&
      validNewTagState(tag,target,key.slice(4))
    if (tag || !sent && status==='unknown') return false
    if (sent && (!validOp(sent.op) || sent.op===attempt.op || !Array.isArray(sent.resourceIds) ||
        sent.resourceIds.length!==1 || sent.resourceIds[0]!==target)) return false
    if (key==='inbox') return form.inbox && (!sent || sent.kind==='inbox')
    if (key.startsWith('add:')) return form.collections.includes(key.slice(4)) &&
      (!sent || sent.kind==='add' && sent.collectionId===key.slice(4))
    return key.startsWith('tag:') && form.tags.includes(key.slice(4)) &&
      (!sent || sent.kind==='tag' && sent.tagId===key.slice(4))
  })
}

// Record a command before dispatch. A refresh during a preview, when no
// command has been sent, leaves the step for explicit user confirmation.
export function trackedStep(progress:CaptureProgress,key:string,persist:()=>void,
  build:(record:StepRecord,sending:()=>void)=>Supplement):Supplement {
  const record:StepRecord = progress.steps.find(step=>step.key===key) ?? {key}
  function update(status:SupplementResult) {
    if (!record.status) progress.steps.push(record)
    record.status=status
    persist()
  }
  const step = build(record,()=>update('unknown'))
  return {label:step.label,status:record.status,async run(checkOnly) {
    const result = await step.run(checkOnly).catch(()=>'unknown' as const)
    update(result)
    return result
  }}
}
