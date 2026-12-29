import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const button = (scope,name)=>scope.getByRole('button',{name,exact:true})
const field = (scope,name)=>scope.getByRole('textbox',{name,exact:true})

async function library(t) {
  const host = await startHost(crypto.randomUUID(),true)
  t.after(()=>host.stop())
  const {page,close} = await openLibrary(host,true)
  t.after(close)
  page.setDefaultTimeout(8000)
  return page
}

test('行尾快捷操作随指针与键盘显隐，鼠标关详情保留行焦点，复制反馈结束后收起',async t=>{
  const page = await library(t)
  const url = 'https://lake.example/岸边#日落'
  await button(page,'收藏').click()
  await field(page,'网址').fill(url)
  await button(page,'确认收藏').click()
  const row = page.locator('main .resource')
  const view = row.locator('.view')
  const actions = row.locator('.row-actions')
  const state = ()=>row.evaluate(node=>{
    const buttons = node.querySelector('.row-actions')
    return [getComputedStyle(buttons).opacity,getComputedStyle(buttons.querySelector('button')).pointerEvents,
      getComputedStyle(node.querySelector('time')).visibility]
  })
  const hidden = ['0','none','visible']
  const visible = ['1','auto','hidden']
  await view.hover()
  assert.deepEqual(await state(),visible)
  await view.click()
  await button(page,'关闭详情').hover()
  const opened = await state()
  await button(page,'关闭详情').click()
  await page.mouse.move(2,2)
  assert.ok(await view.evaluate(el=>el===document.activeElement))
  assert.deepEqual([opened,await state()],[hidden,hidden])
  for (let i=0;i<8 && !await actions.locator(':focus-visible').count();i++) await page.keyboard.press('Tab')
  assert.equal(await actions.locator('button:focus-visible').count(),1)
  assert.deepEqual(await state(),visible)
  await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.copied=text}})
  await row.hover()
  await actions.locator('button[aria-label^="复制地址"]').click()
  await page.mouse.move(2,2)
  await row.locator('[data-copy=ok]').waitFor()
  assert.equal(await page.evaluate(()=>window.copied),url)
  assert.deepEqual(await state(),visible)
  await row.locator('[data-copy=ok]').waitFor({state:'detached'})
  assert.deepEqual(await state(),hidden)
})

// Seed through the same authenticated host used by the library. The page and
// the independent counts below never rely on pre-existing browser storage.
async function seed(host) {
  const uuid = ()=>crypto.randomUUID()
  let token = host.ticket
  async function post(path,body) {
    const response = await fetch(host.origin+'/api/'+path,{method:'POST',body:JSON.stringify(body),
      headers:{Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+token}})
    assert.equal(response.status,200,path+' '+(body.kind ?? ''))
    return response.json()
  }
  token = (await post('session',{})).token
  const labels = ['海岸地图','Field Notes','山间观察手册','城市光影','林间漫步','周末骑行','色彩指南','湖畔速写',
    'Atlas Studio','鸟类图鉴','潮汐日历','Light Lab','自然笔记','夜空图谱','木版画集','岛屿散记']
  const topics = ['海风','春日','日落','薄雾','夏夜','雪线','秋色','青山','流云','星河','露营','花期']
  const domains = ['map','notes','trail','photo','woods','ride','palette','sketch','atlas','birds','tide','lab','wild','sky','print','island']
  const ids = []
  for (let i=0;i<512;i++) {
    const n = i%labels.length
    const topic = topics[Math.floor(i/labels.length)%topics.length]
    const title = labels[n]+' · '+topic+' '+String(Math.floor(i/labels.length)+1).padStart(2,'0')
    const {item} = await post('save',{op:uuid(),url:'https://'+domains[n]+'.example/notes/'+(i+1)+'?q='+topic+'#图例'})
    const values = {title,note:i%3===0?'整理图例与路线。':'对照不同季节的变化。',sourceName:i%2?'山野周刊':'Open Studio'}
    await post('edit',{op:uuid(),id:item.id,versions:{title:1,note:1,sourceName:1},values})
    ids.push(item.id)
  }
  async function apply(kind,targets,extra={}) {
    for (let i=0;i<targets.length;i+=64) {
      const intent = {kind,resourceIds:targets.slice(i,i+64),...extra}
      const {preview} = await post('preview-organize',intent)
      await post('organize',{...intent,op:uuid(),preview})
    }
  }
  const groups = [['自然观察','Leaf','pine'],['设计资料','Palette','rose'],['实用工具','Folder','blue'],
    ['周末出行','Map','pine'],['灵感收集','Star','rose'],['摄影笔记','Camera','blue']]
  for (const [i,[name,icon,color]] of groups.entries()) {
    const {collection} = await post('organize',{op:uuid(),kind:'create',name,icon,color})
    await apply('add',ids.filter((_,j)=>j%7===i || j%17===i),{collectionId:collection.id})
  }
  for (const [i,name] of ['地图','阅读','色彩','灵感','参考','旅行','周刊','资料','待研究','手绘'].entries()) {
    const {tag} = await post('organize',{op:uuid(),kind:'create-tag',name})
    await apply('tag',ids.filter((_,j)=>j%10===i || j%13===i || (i===0 && j%2===0) || (i===1 && j%3===0)),{tagId:tag.id})
  }
  await apply('pin',ids.filter((_,i)=>i%31===0))
  await apply('inbox',ids.filter((_,i)=>i%8===0))
  const snapshot = await post('list',{organization:true})
  assert.equal(snapshot.items.length,512)
  return snapshot
}

async function organizeSequence(page,snapshot,shot=async()=>{}) {
  const search = page.getByRole('searchbox').first()
  const all = page.locator('main .resource')
  const ids = rows=>rows.evaluateAll(nodes=>nodes.map(node=>node.dataset.id).sort())
  const topic = snapshot.tags.find(tag=>tag.name==='阅读')
  const tagged = new Set(snapshot.resourceTags.filter(link=>link.active && link.tagId===topic.id).map(link=>link.resourceId))
  const found = snapshot.items.filter(item=>item.sourceName==='山野周刊')
  const expected = found.filter(item=>tagged.has(item.id)).map(item=>item.id).sort()
  assert.equal(found.length,256)
  assert.ok(expected.length>80)
  await search.fill('山野周刊')
  await page.getByRole('listbox',{name:'搜索建议'}).waitFor()
  await shot('suggest')
  await page.keyboard.press('Escape')
  assert.equal(await search.inputValue(),'山野周刊')
  assert.equal(await all.count(),found.length)
  await page.locator('button.filter-trigger').click()
  const panel = page.getByRole('region',{name:'筛选资源'})
  await button(panel,'标签').click()
  await button(panel,'阅读').click()
  await button(panel,'查看 '+expected.length+' 项').waitFor()
  await shot('filter')
  await button(panel,'查看 '+expected.length+' 项').click()
  assert.deepEqual(await ids(all),expected)
  const start=all.nth(58)
  await start.scrollIntoViewIfNeeded()
  assert.ok(await page.locator('main .rows').evaluate(el=>el.scrollTop>0))
  await start.locator('.view').click({modifiers:['Control']})
  await all.nth(63).locator('.view').click({modifiers:['Shift']})
  await button(page,'退出选择 (6)').waitFor()
  const selected=page.locator('main .resource[data-checked=true]')
  const targets=await ids(selected)
  assert.equal(targets.length,6)
  assert.ok(targets.every(id=>expected.includes(id)))
  const group = snapshot.collections.find(c=>c.name==='摄影笔记')
  const members = s=>s.memberships.filter(link=>link.active && link.collectionId===group.id).map(link=>link.resourceId).sort()
  const initial=members(snapshot)
  const after=[...new Set([...initial,...targets])].sort()
  assert.ok(after.length>initial.length)
  await shot('batch')
  await button(page,'加入集合').click()
  await page.getByRole('menuitem',{name:'更多整理…'}).click()
  const dialog=page.getByRole('dialog',{name:'整理到集合'})
  await dialog.getByRole('combobox',{name:'目标集合'}).selectOption({label:group.name})
  assert.deepEqual(await ids(dialog.locator('details li')),targets)
  assert.equal(await dialog.locator('details li').filter({hasText:'添加'}).count(),after.length-initial.length)
  await shot('preview')
  const refreshed=()=>page.waitForResponse('**/api/list').then(response=>response.json())
  const saved=refreshed()
  await button(dialog,'确认添加').click()
  assert.deepEqual(members(await saved),after)
  await button(page,'撤销整理').waitFor()
  await shot('undo')
  const reverted=refreshed()
  await page.keyboard.press('Control+z')
  assert.deepEqual(members(await reverted),initial)
  await page.getByText('已撤销',{exact:true}).waitFor()
  assert.equal(await search.inputValue(),'山野周刊')
  assert.deepEqual(await ids(all),expected)
  assert.deepEqual(await ids(selected),targets)
  return {found:found.length,filtered:expected.length,selected:targets.length,added:after.length-initial.length,restored:initial.length}
}

test('512 项 · 搜索、标签筛选、滚动、连选、整理和 Ctrl+Z 与真实归属一致',async t=>{
  const id=crypto.randomUUID()
  const setup=await startHost(id,true)
  const snapshot=await seed(setup).finally(()=>setup.stop())
  const host=await startHost(id)
  t.after(()=>host.stop())
  const {page,close}=await openLibrary(host,true)
  t.after(close)
  page.setDefaultTimeout(15000)
  await page.locator('main .resource').first().waitFor()
  await organizeSequence(page,snapshot)
})

async function add(page,title) {
  await button(page,'收藏').click()
  await field(page,'网址').fill('https://lake.example/notes#'+title)
  await field(page,'名称').fill(title)
  await button(page,'确认收藏').click()
  await button(page,'查看 '+title).waitFor()
}

test('撤销先前固定时保留随后开启的零勾选多选和键盘焦点',async t=>{
  const page=await library(t)
  await add(page,'星图')
  await button(page,'查看 星图').hover()
  await button(page,'固定 星图').click()
  await button(page,'撤销整理').waitFor()
  await button(page,'多选').click()
  const exit=button(page,'退出选择 (0)')
  await exit.waitFor()
  assert.ok(await exit.evaluate(el=>el===document.activeElement))
  await button(page,'撤销整理').click()
  await page.getByText('已撤销',{exact:true}).waitFor()
  assert.equal(await page.locator('.workspace').getAttribute('data-batch'),'true')
  assert.ok(await exit.evaluate(el=>el===document.activeElement))
  await exit.press('Enter')
  await button(page,'查看 星图').hover()
  assert.equal(await button(page,'固定 星图').getAttribute('aria-pressed'),'false')
})

test('窄窗详情不会撤销隐藏的回收或跳过它撤销更早的整理',async t=>{
  const page=await library(t)
  for (const title of ['海湾','灯塔']) await add(page,title)
  const view=button(page,'查看 灯塔')
  const removed=button(page,'查看 海湾')
  await view.hover()
  await button(page,'固定 灯塔').click()
  await button(page,'撤销整理').waitFor()
  await page.setViewportSize({width:390,height:430})
  await removed.press('Shift+F10')
  await page.getByRole('menuitem',{name:'移至回收站'}).click()
  await removed.waitFor({state:'hidden'})
  await button(page,'撤销删除').waitFor()
  await view.press('Enter')
  const detail=page.getByRole('dialog',{name:'资源详情'})
  const edit=button(detail,'编辑')
  await edit.waitFor()
  const writes=[]
  page.on('request',request=>{
    if (request.method()==='POST' && request.url().includes('/api/')) {
      const kind=request.postDataJSON()?.kind
      if (kind?.startsWith('undo')) writes.push(kind)
    }
  })
  await edit.press('Control+z')
  await edit.press('Escape')
  await view.and(page.locator(':focus')).waitFor()
  assert.deepEqual(writes,[])
  assert.equal(await removed.count(),0)
  assert.equal(await button(page,'撤销删除').count(),1)
  assert.equal(await button(page,'撤销整理').count(),1)
  await view.press('Control+z')
  await removed.waitFor()
  assert.deepEqual(writes,['undo-delete'])
  assert.equal(await button(page,'取消固定 灯塔').count(),1)
})

test('连续回收两条资源，较早的撤销只恢复该条，另一条仍可独立撤销',async t=>{
  const page=await library(t)
  for(const title of ['晨光','海风']) await add(page,title)
  const notice=title=>button(page,'撤销删除').and(page.locator(`[aria-description="${title}"]`))
  for(const title of ['晨光','海风']) {
    const view=button(page,'查看 '+title)
    await view.press('Shift+F10')
    await page.getByRole('menuitem',{name:'移至回收站'}).click()
    await view.waitFor({state:'hidden'})
    await notice(title).waitFor()
  }
  assert.equal(await button(page,'撤销删除').count(),2)
  await page.getByRole('region',{name:'操作通知'}).hover()
  await notice('晨光').click()
  await button(page,'查看 晨光').waitFor()
  assert.equal(await button(page,'查看 海风').count(),0)
  await notice('海风').click()
  await button(page,'查看 海风').waitFor()
  assert.equal(await button(page,'撤销删除').count(),0)
})

test('从收藏找回并整理到集合，首页按固定顺序复用完整深链',async t=>{
  const page=await library(t)
  page.setDefaultTimeout(15000)
  const first='晨风'
  const title='溪谷手册'
  const url='https://lake.example/路线/林间?q=雪线&view=2#图例'
  await add(page,first)
  await button(page,'查看 '+first).hover()
  await button(page,'固定 '+first).click()
  await button(page,'取消固定 '+first).waitFor()
  await button(page,'收藏').click()
  await field(page,'网址').fill(url)
  await field(page,'名称').fill(title)
  await button(page,'确认收藏').click()
  const view=button(page,'查看 '+title)
  await view.waitFor()
  await button(page,'新建集合').click()
  await field(page,'集合名称').fill('山林资料')
  await button(page,'创建集合').click()
  await button(page,'山林资料').waitFor()

  const search=page.getByRole('searchbox').first()
  await search.fill('溪谷')
  await search.press('Escape')
  assert.equal(await page.locator('main .resource').count(),1)
  await view.hover()
  await button(page,'固定 '+title).click()
  await button(page,'取消固定 '+title).waitFor()
  await view.press('Shift+F10')
  await page.getByRole('menuitem',{name:/加入集合/}).click()
  await page.getByRole('menuitem',{name:'山林资料',exact:true}).click()
  await page.locator('main .resource').getByText('山林资料',{exact:true}).waitFor()
  await search.fill('')
  await button(page,'已固定').click()
  const order=page.locator('main .resource .view')
  await order.nth(1).waitFor()
  assert.deepEqual(await order.evaluateAll(rows=>rows.map(r=>r.ariaLabel)),['查看 '+first,'查看 '+title])
  await button(page,'首页').click()
  const pins=page.getByRole('region',{name:'已固定'}).getByRole('link')
  await pins.nth(1).waitFor()
  assert.deepEqual(await pins.locator('strong').allTextContents(),[first,title])
  assert.equal(await pins.nth(1).getAttribute('href'),url)
  await button(page,'快捷集合').click()
  const quick=page.getByRole('region',{name:'快捷集合'})
  const group=button(quick,'山林资料')
  if (await group.getAttribute('aria-expanded')==='false') await group.click()
  const link=quick.getByRole('link',{name:title})
  assert.equal(await link.getAttribute('href'),url)
  await page.context().route('https://lake.example/**',route=>route.fulfill({body:'offline',contentType:'text/plain'}))
  const child=page.context().waitForEvent('page')
  await link.click()
  const opened=await child
  await opened.waitForLoadState()
  assert.equal(opened.url(),new URL(url).href)
  await opened.close()
})
