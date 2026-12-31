// Only the extension worker uses this module. IndexedDB stores a non-exportable
// CryptoKey, not an encoded secret next to each chrome.storage.local record.
async function loadVaultKey(allowCreate) {
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open('foltide-vault',1)
    open.onupgradeneeded=()=>open.result.createObjectStore('keys')
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>resolve(open.result)
  })
  try {
    function access(newKey) {
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('keys',newKey?'readwrite':'readonly',{durability:'strict'})
        const store=tx.objectStore('keys')
        const request=newKey?store.add(newKey,'local'):store.get('local')
        tx.oncomplete=()=>resolve(request.result)
        tx.onabort=()=>reject(tx.error)
      })
    }
    const existing=await access()
    if (existing || !allowCreate) return existing
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    await access(key)
    return await access()
  } finally { db.close() }
}

class VaultError extends Error {
  constructor() { super(FoltideI18n.t('wVault')) }
}

function createVault(store) {
  const protectedNames=new Set(['origin','token','clientId','libraryId','review','vaultCheck'])
  const sensitive=name=>protectedNames.has(name) || name.startsWith('queue:') || name.startsWith('delivery:')
  const encoder=new TextEncoder()
  const params=(name,iv)=>({name:'AES-GCM',iv,additionalData:encoder.encode('foltide:1:'+name)})
  const damaged=Symbol('unreadable')
  let key

  function encode(bytes) {
    let text=''
    for (let i=0;i<bytes.length;i+=8192) text+=String.fromCharCode(...bytes.subarray(i,i+8192))
    return btoa(text)
  }
  const decode=text=>Uint8Array.from(atob(text),ch=>ch.charCodeAt(0))
  async function seal(name,value) {
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const bytes=encoder.encode(JSON.stringify(value))
    const encrypted=await crypto.subtle.encrypt(params(name,iv),key,bytes)
    return {sealed:1,iv:encode(iv),data:encode(new Uint8Array(encrypted))}
  }
  async function unseal(name,record) {
    if (record?.sealed!==1) throw new VaultError()
    const plain=await crypto.subtle.decrypt(params(name,decode(record.iv)),key,decode(record.data))
    return JSON.parse(new TextDecoder().decode(plain))
  }

  // Run under the same serial queue as pairing and capture. Check the durable
  // key on every operation, including after Chrome restarts or clears storage.
  async function unlock(accept=false) {
    try {
      const marker=await store.get(['vaultCheck','consentVersion'])
      if (Object.hasOwn(marker,'vaultCheck')) {
        key=await loadVaultKey(false)
        if (!key || await unseal('vaultCheck',marker.vaultCheck)!==1) throw new VaultError()
        if (accept && marker.consentVersion!==1) await store.set({consentVersion:1,menuPending:true})
        return
      }
      if (!accept || marker.consentVersion===1) throw new VaultError()
      const old=await store.get(null)
      const fields=Object.entries(old).filter(([name])=>sensitive(name))
      key=await loadVaultKey(!fields.some(([,value])=>value?.sealed!=null))
      if (!key) throw new VaultError()
      const migrated={consentVersion:1,menuPending:true,vaultCheck:await seal('vaultCheck',1)}
      // An absent delivery record in 0.1.0 meant an unknown outcome. Mark
      // that explicitly so a missing record after upgrade cannot cause replay.
      for (const [name,value] of fields) {
        if (value?.sealed!=null) {
          await unseal(name,value)
          continue
        }
        const sealed=await seal(name,value)
        if (JSON.stringify(await unseal(name,sealed))!==JSON.stringify(value)) throw new VaultError()
        migrated[name]=sealed
        if (name.startsWith('queue:')) {
          const meta='delivery:'+name.slice(6)
          if (!Object.hasOwn(old,meta)) migrated[meta]=await seal(meta,null)
        }
      }
      // No removal or intermediate plaintext copy. Retry the same migration
      // if the worker stops or the single storage write exceeds the quota.
      await store.set(migrated)
    } catch { throw new VaultError() }
  }

  async function get(names) {
    const values=await store.get(names)
    await Promise.all(Object.entries(values).map(async([name,value])=>{
      if (!sensitive(name)) return
      try { values[name]=await unseal(name,value) }
      catch {
        if (protectedNames.has(name)) throw new VaultError()
        values[name]=damaged
      }
    }))
    return values
  }
  async function set(values) {
    const output={...values}
    try {
      for (const [name,value] of Object.entries(values)) {
        if (sensitive(name)) output[name]=await seal(name,value)
      }
    } catch { throw new VaultError() }
    await store.set(output)
  }
  return {unlock,get,set,damaged,remove:names=>store.remove(names)}
}
