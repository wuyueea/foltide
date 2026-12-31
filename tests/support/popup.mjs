import {setTimeout as wait} from 'node:timers/promises'

export async function until(fn,label) {
  const deadline=Date.now()+10000
  let result
  do {
    result=await fn()
    if (result) return result
    await wait(65)
  } while (Date.now()<deadline)
  throw Error('Timeout: '+label)
}

// Use the real action target, never a regular tab pointed at popup.html.
export function popupTools(client) {
  const {cdp,id,context,page}=client
  const targets=async()=>(await cdp.send('Target.getTargets')).targetInfos
  const popupTarget=async()=> (await targets()).find(t=>t.url==='chrome-extension://'+id+'/popup.html')
  let sessionId,counter=0
  const requests=new Map()
  cdp.on('Target.receivedMessageFromTarget',event=>{
    const {id,result,error}=JSON.parse(event.message)
    const request=requests.get(id)
    if (!request) return
    requests.delete(id)
    if (error) request.reject(Error(error.message))
    else request.resolve(result)
  })
  async function send(method,params={}) {
    const id=++counter
    const answer=new Promise((resolve,reject)=>requests.set(id,{resolve,reject}))
    await cdp.send('Target.sendMessageToTarget',{sessionId,message:JSON.stringify({id,method,params})})
    return answer
  }
  async function evaluate(expression) {
    const data=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})
    if (data.exceptionDetails) throw Error(data.exceptionDetails.exception.description)
    return data.result.value
  }
  const status=()=>evaluate('document.getElementById("feedback")?.textContent')
  async function open() {
    await client.popup()
    const {targetId}=await until(popupTarget,'browser popup')
    ;({sessionId}=await cdp.send('Target.attachToTarget',{targetId,flatten:false}))
    await until(()=>evaluate('document.getElementById("skeleton")?.hidden && !document.getElementById("actions").inert'),'popup ready')
  }
  let other
  async function dismiss() {
    await cdp.send('Target.detachFromTarget',{sessionId})
    other??=await context.newPage()
    await other.bringToFront()
    await until(async()=>!await popupTarget(),'popup closes on tab change')
    await page.bringToFront()
    await page.waitForFunction(()=>document.visibilityState==='visible')
  }
  return {targets,popupTarget,send,evaluate,status,open,dismiss}
}
