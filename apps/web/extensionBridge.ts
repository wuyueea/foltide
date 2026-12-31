export const officialExtensionId = 'aflllkdadnkpkbmbeoebafinpoaefach'

type Runtime = {
  lastError?:unknown
  sendMessage:(id:string,message:object,reply:(response?:Response)=>void)=>void
}
type Response = {
  ok:boolean,accepted?:boolean,vaultError?:boolean,reason?:string,connected?:boolean,
  paired?:boolean,sameOrigin?:boolean,sameLibrary?:boolean,sameClient?:boolean,pendingCount?:number,review?:boolean
}
export type ExtensionStatus =
  | {installed:false}
  | {installed:true,accepted:false}
  | {installed:true,accepted:true,vaultError:true}
  | {installed:true,accepted:true,vaultError:false,paired:boolean,sameOrigin:boolean,sameLibrary:boolean,
      sameClient:boolean,pendingCount:number,review:boolean}
export type PairMode = 'connect' | 'reconnect' | 'switch'

function send(message:object,timeout:number) {
  return new Promise<Response | undefined>(resolve=>{
    const runtime = (window as Window & {chrome?:{runtime?:Runtime}}).chrome?.runtime
    if (!runtime?.sendMessage) return resolve(undefined)
    const timer = window.setTimeout(()=>resolve(undefined),timeout)
    try {
      runtime.sendMessage(officialExtensionId,message,response=>{
        clearTimeout(timer)
        // Chrome requires reading lastError inside the callback, even after a timeout.
        resolve(runtime.lastError ? undefined : response)
      })
    } catch {
      clearTimeout(timer)
      resolve(undefined)
    }
  })
}

export async function probeExtension(libraryId:string | null,clientIds:string[]):Promise<ExtensionStatus> {
  const result = await send({type:'external-status',libraryId,clientIds},3000)
  if (result?.ok!==true) return {installed:false}
  if (result.accepted!==true) return {installed:true,accepted:false}
  if (result.vaultError) return {installed:true,accepted:true,vaultError:true}
  const {paired,sameOrigin,sameLibrary,sameClient,pendingCount,review} = result
  if (typeof paired!=='boolean' || typeof sameOrigin!=='boolean' || typeof sameLibrary!=='boolean' ||
      typeof sameClient!=='boolean' || typeof review!=='boolean' || typeof pendingCount!=='number' ||
      !Number.isSafeInteger(pendingCount) || pendingCount<0) return {installed:false}
  return {installed:true,accepted:true,vaultError:false,paired,sameOrigin,sameLibrary,sameClient,pendingCount,review}
}

// A timeout does not cancel the serialized worker job. Remember only that
// uncertainty across settings navigation, never the credential or library.
let awaitingPair = false

export async function waitForPendingPair() {
  if (awaitingPair && (await probeExtension(null,[])).installed) awaitingPair = false
  return !awaitingPair
}

export async function pairExtension(payload:{code:string,mode:PairMode,expectedLibraryId?:string | null}) {
  const result = await send({type:'external-pair',...payload},8000)
  awaitingPair = !result
  if (!result) return {installed:false} as const
  return {installed:true,connected:result.ok===true && result.connected===true,reason:result.reason} as const
}
