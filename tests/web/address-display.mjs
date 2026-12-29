import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayRow } from '../../apps/web/address.ts'

test('中文深链只转换可读汉字，保留分隔符、不可见字符与不合法序列',()=>{
  const keep = '%2F%2f%3F%23%25%26%3D%20%00%E2%80%AE%E3%80%80%EF%BB%BF%ED%A0%80%E4%BD%FF'
  const host = 'https://lake.example:8443/%e7%94%bb%E8%B0%B1'+keep+'?q=%E4%B8%80#%F0%A0%AE%B7'
  const row = Object.freeze({host,title:host.replace('https://','').replace(':8443',''),versions:{title:1,url:1}})
  assert.deepEqual(displayRow(row),{
    address:'https://lake.example:8443/画谱'+keep+'?q=一#𠮷',
    title:'lake.example/画谱'+keep+'?q=一#𠮷',
  })
  for (const versions of [{title:2,url:1},{title:1,url:2},undefined])
    assert.equal(displayRow({...row,versions}).title,row.title)
  assert.equal(displayRow({...row,title:'原文 %E7%94%BB'}).title,'原文 %E7%94%BB')
})
