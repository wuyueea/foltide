import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayRow } from '../../packages/ui/address.ts'
import { categoryNames, findLibraryIcons, icons, libraryCategories, recommendLibraryIcon } from '../../packages/ui/collectionIcons.ts'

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

test('R2-2b · 72 个集合图标可按中英文名称和别名查找，旧分类参数与桌面快捷窗兼容',()=>{
  const all=findLibraryIcons('','all',[])
  assert.equal(all.length,72)
  assert.equal(new Set(all.map(item=>item.id)).size,72)
  assert.deepEqual(findLibraryIcons('','全部',[]),all)
  assert.deepEqual(libraryCategories.map(key=>categoryNames[key].en),
    ['Common','Creative','Study','Tech','Work','Life','All'])
  for (const key of libraryCategories) {
    const group=findLibraryIcons('',key,[])
    assert.equal(group.length,key==='all'?72:12)
    for (const label of Object.values(categoryNames[key])) assert.deepEqual(findLibraryIcons('',label,[]),group)
  }
  for (const {id,label,labelEn} of all) {
    assert.ok(icons[id])
    assert.match(label,/\p{Script=Han}/u)
    assert.match(labelEn,/^[A-Za-z][A-Za-z -]*$/)
    for (const query of [label,labelEn]) {
      assert.ok(findLibraryIcons(query,'common',[]).some(item=>item.id===id),query)
    }
  }
  for (const [query,id] of [['摄影','Camera'],['PHOTOGRAPHY','Camera'],['folder-open','FolderOpen'],
    ['人工智能','Bot'],['AI','Bot'],['Travel','Map'],['旅行','Map'],['Mail','Mail']]) {
    assert.ok(findLibraryIcons(query,'all',[]).some(item=>item.id===id),query)
    assert.equal(recommendLibraryIcon(query),id,query)
  }
})
