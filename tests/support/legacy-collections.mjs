import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dev } from '../../tools/host.mjs'

// Reproduce the v3 collection rows and typed create receipts of a stopped test
// library. System.Text.Json escapes Chinese characters in the command digest.
export function seedLegacyCollections(id,names,nameKey=name=>name.normalize('NFKC').toLowerCase()) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('Expected a test library UUID')
  const db = new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
  try {
    return names.map(name=>{
      const op = randomUUID()
      const collection = {id:randomUUID(),name,icon:'Folder',color:'pine',version:1}
      const command = {Op:op,Kind:'create',Name:name,Icon:collection.icon,Color:collection.color}
      const encoded = JSON.stringify(command).replace(/[^\x00-\x7f]/g,
        c=>'\\u'+c.charCodeAt(0).toString(16).toUpperCase().padStart(4,'0'))
      const fingerprint = Buffer.concat([Buffer.from([2]),createHash('sha256').update(encoded).digest()])
      const receipt = {Op:op,Kind:'create',Command:command,Changes:[],
        Collection:{Id:collection.id,Name:name,Icon:collection.icon,Color:collection.color,Version:1}}
      db.prepare('INSERT INTO collections(id,name,name_key,icon,color,version) VALUES(?,?,?,?,?,1)')
        .run(collection.id,name,nameKey(name),collection.icon,collection.color)
      db.prepare('INSERT INTO receipts(op,fingerprint,result) VALUES(?,?,?)').run(op,fingerprint,JSON.stringify(receipt))
      return {op,kind:'create',command:{op,kind:'create',name,icon:collection.icon,color:collection.color},collection,changes:[]}
    })
  } finally { db.close() }
}
