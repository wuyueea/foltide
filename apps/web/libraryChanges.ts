import { useEffect, useLayoutEffect, useRef } from 'react'

type Change = {revision:number,origin:string}
type Changes = {generation:string,revision:number,iconRevision:number,iconChanges:Change[]}
export type PassiveRead = {current:()=>boolean,unauthorized:()=>void}
type Options = {
  generation:string
  request:(path:string)=>Promise<Response>
  replaced:()=>void
  paused:()=>boolean
  refresh:(read:PassiveRead)=>Promise<unknown>
  icons:{invalidate:(origin:string)=>void,invalidateAll:()=>void,update:(url:string,image:string)=>void,retryFailed:()=>void}
}

function counter(value:number) {
  return Number.isSafeInteger(value) && value>=0
}

function invalidate(icons:Options['icons'],seen:number,changes:Changes) {
  const {iconRevision,iconChanges} = changes
  const delta = iconChanges.filter(change=>change.revision>seen)
  if (delta.length!==iconRevision-seen || delta.some(({revision,origin},index)=>
    revision!==seen+index+1 || !/^https?:\/\//.test(origin) || new URL(origin).origin!==origin)) {
    icons.invalidateAll()
    return
  }
  for (const {origin} of delta) icons.invalidate(origin)
}

// A list stamp is sampled under the host's read lock. Never acknowledge a
// revision sampled *after* a list read: a different client may have written.
export function readStamp(response:Response) {
  const revision = response.headers.get('Foltide-Revision')
  const iconRevision = response.headers.get('Foltide-Icon-Revision')
  if (!revision || !counter(+revision)) return
  return {revision:+revision,iconRevision:iconRevision && counter(+iconRevision) ? +iconRevision : 0}
}

export function useLibraryChanges(ready:boolean,options:Options) {
  const latest = useRef(options)
  const seen = useRef({revision:-1,iconRevision:-1})
  const checking = useRef(false)
  const stopped = useRef(false)
  const epoch = useRef(0)
  useLayoutEffect(()=>{
    latest.current=options
    if (options.paused()) epoch.current++
  })
  useEffect(()=>{
    if (!ready || stopped.current) return
    let timer:number|undefined
    function clear() {
      window.clearInterval(timer)
      timer=undefined
    }
    function unauthorized() {
      stopped.current=true
      clear()
    }
    async function checkChanges() {
      const started=epoch.current
      const current=()=>started===epoch.current && document.visibilityState==='visible' &&
        !stopped.current && !latest.current.paused()
      if (checking.current || !current()) return
      checking.current=true
      try {
        const response=await latest.current.request('library-changes')
        if (response.status===401) return unauthorized()
        if (response.status!==200) return
        const changes:Changes=await response.json()
        if (!current() || typeof changes.generation!=='string') return
        if (changes.generation!==latest.current.generation) {
          clear()
          latest.current.replaced()
          return
        }
        if (!counter(changes.revision) || !counter(changes.iconRevision) || !Array.isArray(changes.iconChanges)) return
        if (changes.iconRevision>seen.current.iconRevision) {
          invalidate(latest.current.icons,seen.current.iconRevision,changes)
          seen.current.iconRevision=changes.iconRevision
        }
        latest.current.icons.retryFailed()
        if (changes.revision>seen.current.revision) await latest.current.refresh({current,unauthorized})
      } catch {
        // A failed probe must not clear data or disrupt foreground recovery.
      } finally { checking.current=false }
    }
    function visibility() {
      clear()
      if (document.visibilityState!=='visible' || stopped.current) return
      void checkChanges()
      timer=window.setInterval(checkChanges,2000)
    }
    window.addEventListener('focus',checkChanges)
    document.addEventListener('visibilitychange',visibility)
    visibility()
    return ()=>{
      epoch.current++
      clear()
      window.removeEventListener('focus',checkChanges)
      document.removeEventListener('visibilitychange',visibility)
    }
  },[ready])
  function rememberRead(list:ReturnType<typeof readStamp>,bin:ReturnType<typeof readStamp>) {
    if (!list || !bin) return
    seen.current.revision=Math.min(list.revision,bin.revision)
    // Only the initial cache is empty. Later changes must go through the
    // origin journal even when the page just completed a local write.
    if (seen.current.iconRevision<0) seen.current.iconRevision=list.iconRevision
  }
  function confirmedIcon(url:string,image:string,revision:number) {
    // Never skip another client's intervening confirmations. A delayed
    // acknowledgement also cannot replace a newer journal-driven image.
    if (revision && revision<seen.current.iconRevision) return
    if (revision===seen.current.iconRevision+1) seen.current.iconRevision=revision
    options.icons.update(url,image)
  }
  return {rememberRead,confirmedIcon}
}
