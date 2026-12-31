import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { coreTerms, formatMessage, isReservedCollectionName, LocaleProvider, plural,
  resolveLocale, syncDocumentLanguage, useLocale } from '../../packages/ui/i18n.ts'
import { startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'
import { seedLegacyCollections } from '../support/legacy-collections.mjs'

const button=(page,name)=>page.getByRole('button',{name,exact:true})
const item=(page,name)=>page.getByRole('menuitem',{name,exact:true})
const field=(page,name)=>page.getByRole('textbox',{name,exact:true})
const active=locator=>locator.evaluate(el=>el===document.activeElement)

test('R2-2a · 跟随首选语言、显式覆盖、文档语言和上下文',()=>{
  assert.equal(resolveLocale(null,['zh-Hant','en']),'zh-CN')
  assert.equal(resolveLocale('system',['',' ZH-TW ']),'zh-CN')
  assert.equal(resolveLocale(undefined,['fr','zh-CN']),'en')
  assert.equal(resolveLocale('system',[]),'en')
  assert.equal(resolveLocale('en',['zh-CN']),'en')
  assert.equal(resolveLocale('zh-CN',['en-US']),'zh-CN')
  const root={lang:''}
  function Label() { return coreTerms[useLocale()].allResources }
  for (const locale of ['zh-CN','en']) {
    syncDocumentLanguage(locale,root)
    assert.equal(root.lang,locale)
    assert.equal(renderToStaticMarkup(createElement(LocaleProvider,{locale},createElement(Label))),
      locale==='en'?'All Resources':'全部资源')
  }
})

test('R2-2a · 双语术语、参数原样插值、英文单复数和保留名',()=>{
  assert.equal(formatMessage('{name} · {n}/{n} {missing}',{name:'$& {n}',n:0}),'$& {n} · 0/0 {missing}')
  assert.equal(plural('en',1,'item','items'),'item')
  for (const n of [0,2]) {
    assert.equal(plural('en',n,'item','items'),'items')
    assert.equal(plural('zh-CN',n,'项','items'),'项')
  }
  for (const name of ['全部资源','收集箱','已固定','最近收藏','回收站','All Resources','Inbox','Pinned','Recent','Trash',
    ' INBOX ',' ＴｒＡＳＨ ','ＡＬＬ　ＲＥＳＯＵＲＣＥＳ','Re\u200bcent'])
    assert.equal(isReservedCollectionName(name),true,name)
  for (const name of ['首页','未归类','集合','标签','Home','Uncategorized','Collections','Tags','My Inbox','Trash（导入）'])
    assert.equal(isReservedCollectionName(name),false,name)
})

async function library(t,legacyNames) {
  const id=crypto.randomUUID()
  if (legacyNames) {
    await (await startHost(id,true)).stop()
    seedLegacyCollections(id,legacyNames)
  }
  const host=await startHost(id,!legacyNames)
  t.after(()=>host.stop())
  const browser=await openLibrary(host,true)
  t.after(()=>browser.close())
  const {page}=browser
  page.setDefaultTimeout(4000)
  await button(page,'收藏').waitFor()
  return page
}

async function capture(page) {
  await button(page,'收藏').click()
  await field(page,'网址').fill('https://leaf.example/试阅')
  await button(page,'确认收藏').click()
  return page.locator('main .resource .view')
}

test('R2-2a · 新建和改名在本地拦截保留名，旧同名集合仍能筛选、改色和改名',async t=>{
  const page=await library(t,['Inbox','Recent'])
  const origin=await capture(page)
  await origin.press('Shift+F10')
  await item(page,'加入集合').click()
  await item(page,'Inbox').click()
  await page.locator('main .membership').getByText('Inbox',{exact:true}).waitFor()
  await button(page,'Recent').click()
  await origin.waitFor({state:'hidden'})
  await button(page,'Inbox').click()
  await origin.waitFor()
  const writes=[]
  page.on('request',request=>{ if (request.url().endsWith('/api/organize')) writes.push(request.postDataJSON()) })
  const name=field(page,'集合名称')
  const reject=async value=>{
    await name.fill(value)
    await name.press('Enter')
    await page.getByText('名称已使用，请换一个名称',{exact:true}).waitFor()
    assert.equal(await name.getAttribute('aria-invalid'),'true')
    assert.deepEqual(writes,[])
  }
  await button(page,'新建集合').click()
  await reject('最近收藏')
  await reject('  ＴＲＡＳＨ  ')
  await page.keyboard.press('Escape')
  await button(page,'放弃修改').click()
  const edit=button(page,'编辑集合 Inbox')
  await edit.press('Enter')
  await reject('INBOX')
  await reject('all resources')
  await name.fill('Inbox')
  await page.getByRole('radio',{name:'陶橙'}).check()
  await button(page,'保存修改').click()
  await button(page,'Inbox').locator('[data-color=orange]').waitFor()
  await edit.press('Enter')
  await name.fill('私人资料')
  await button(page,'保存修改').click()
  await button(page,'私人资料').locator('[data-color=orange]').waitFor()
  await origin.waitFor()
  assert.deepEqual(writes.map(w=>w.name),['Inbox','私人资料'])
})

async function checkDock(page,name) {
  const dialog=page.getByRole('dialog',{name,exact:true})
  for (const width of [831,830,390,1280]) {
    const height=width===390?660:631
    await page.setViewportSize({width,height})
    await page.locator('.open-navigation').waitFor({state:width<=830?'visible':'detached'})
    const box=await dialog.evaluate(async el=>{
      await Promise.all(el.getAnimations().map(a=>a.finished))
      const {x,y,width,height}=el.getBoundingClientRect()
      const veil=el.parentElement.querySelector(':scope > .modal-backdrop')
      return {x,y,width,height,card:getComputedStyle(el).backgroundColor,
        backdrop:getComputedStyle(veil).backgroundColor,dark:document.documentElement.dataset.mode==='dark'}
    })
    const label=name+' @ '+width
    assert.equal(box.x,width<=830?(width-box.width)/2:196,label)
    assert.ok(Math.abs(box.y-(height-box.height)/2)<0.5,label)
    assert.ok(box.x>0 && box.x+box.width<width && box.y>0,label)
    if (name==='新建集合' || name==='编辑集合') assert.equal(box.width,372,label)
    assert.equal(box.card,box.dark?'rgb(25, 31, 33)':'rgb(255, 255, 255)',label)
    assert.equal(box.backdrop,box.dark?'rgba(0, 0, 0, 0.34)':'rgba(16, 37, 43, 0.14)',label)
  }
}

test('R1 U1 · 右键和键盘共用单项菜单，侧出集合可分层返回原行',async t=>{
  const page=await library(t)
  const origin=await capture(page)
  await origin.press('Shift+F10')
  const menu=page.getByRole('menu')
  const bounds=await menu.boundingBox()
  assert.equal(Math.round(bounds.width),238)
  assert.equal(Math.round(bounds.height),235)
  assert.equal(await item(page,'编辑资源').getAttribute('aria-keyshortcuts'),'F2')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const join=item(page,'加入集合')
  assert(await active(join))
  await page.keyboard.press('ArrowRight')
  const sub=page.getByRole('menu',{name:'加入集合',exact:true})
  assert.equal(Math.round((await sub.boundingBox()).width),218)
  assert.equal(await page.getByRole('menu').count(),2)
  assert(await active(item(sub,'新建集合并加入')))
  await page.keyboard.press('Escape')
  assert(await active(join))
  await page.keyboard.press('Escape')
  assert(await active(origin))
  await origin.click({button:'right'})
  await join.hover()
  await sub.waitFor()
  await item(sub,'新建集合并加入').click()
  assert(await active(field(page,'集合名称')))
  await page.keyboard.press('Escape')
  assert(await active(origin))
})

test('R1 C1 · 侧栏新建集合的初焦与双预览，低窗动作可见，退出回加号',async t=>{
  const page=await library(t)
  const add=button(page,'新建集合')
  const dialog=page.getByRole('dialog',{name:'新建集合'})
  await add.click()
  const fieldName=field(dialog,'集合名称')
  assert(await active(fieldName))
  const geometry=()=>dialog.evaluate(async el=>{
    await Promise.all(el.getAnimations().map(a=>a.finished))
    const {x,y,width,height}=el.getBoundingClientRect()
    return [x,y,width,height].map(Math.round)
  })
  assert.deepEqual(await geometry(),[196,64,372,503])
  assert.equal(await dialog.evaluate(el=>getComputedStyle(el).borderRadius),'10px')
  await checkDock(page,'新建集合')
  const previews=dialog.getByRole('group',{name:'集合预览'})
  assert.equal(await previews.getByText('新集合',{exact:true}).count(),2)
  await fieldName.fill('自然影像')
  await dialog.getByRole('radio',{name:'陶橙'}).check()
  assert.equal(await previews.getByText('自然影像',{exact:true}).count(),2)
  assert.equal(await previews.locator('[data-icon=Camera][data-color=orange]').count(),2)
  await page.setViewportSize({width:390,height:430})
  assert.deepEqual(await geometry(),[9,12,372,406])
  assert(await button(dialog,'创建集合').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
  await page.setViewportSize({width:1280,height:631})
  await page.keyboard.press('Escape')
  await button(page,'放弃修改').click()
  assert(await active(add))
})

test('R1 图色 · 常用优先展示已用图标，全部七十二个，搜索开文件夹后新建并加入',async t=>{
  const page=await library(t)
  const origin=await capture(page)
  const add=button(page,'新建集合')
  const dialog=page.getByRole('dialog',{name:'新建集合'})
  const grid=dialog.getByRole('group',{name:'集合图标'}).getByRole('button')
  await add.click()
  assert.deepEqual(await dialog.getByRole('group',{name:'图标分类'}).getByRole('button').allTextContents(),
    ['常用','创作','学习','技术','工作','生活','全部'])
  assert.equal(await grid.count(),12)
  assert.equal(await dialog.getByRole('radio').count(),12)
  const swatches=()=>dialog.getByRole('radio').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).backgroundColor))
  assert.deepEqual(await swatches(),[
    'rgb(73, 89, 105)','rgb(204, 36, 74)','rgb(204, 76, 15)','rgb(168, 103, 4)',
    'rgb(80, 129, 4)','rgb(0, 131, 75)','rgb(0, 132, 123)','rgb(0, 117, 177)',
    'rgb(32, 88, 220)','rgb(113, 49, 208)','rgb(167, 44, 170)','rgb(195, 27, 115)',
  ])
  await page.emulateMedia({colorScheme:'dark'})
  await page.waitForFunction(()=>document.documentElement.dataset.mode==='dark')
  assert.equal((await swatches())[8],'rgb(121, 167, 255)')
  await page.emulateMedia({colorScheme:'light'})
  for (const name of ['设计图','代码','阅读','摄影','城市']) {
    await field(dialog,'集合名称').fill(name)
    await button(dialog,'创建集合').click()
    await button(page,name).waitFor()
    await add.click()
  }
  assert.equal(await grid.count(),17)
  assert.deepEqual(await grid.evaluateAll(nodes=>nodes.slice(0,5).map(el=>el.dataset.icon)),
    ['Palette','CodeXml','BookOpen','Camera','Map'])
  await button(dialog,'全部').click()
  assert.equal(await grid.count(),72)
  assert.equal(await grid.evaluateAll(nodes=>new Set(nodes.map(el=>el.getBoundingClientRect().x)).size),9)
  await page.keyboard.press('Escape')
  await origin.press('Shift+F10')
  await item(page,'加入集合').click()
  await item(page,'新建集合并加入').click()
  await field(dialog,'集合名称').fill('草稿')
  await field(dialog,'搜索图标').fill('folder-open')
  assert.equal(await grid.count(),1)
  await grid.click()
  await dialog.getByRole('radio',{name:'海蓝'}).check()
  await button(dialog,'创建集合').click()
  await page.locator('main .membership [data-icon=FolderOpen][data-color=blue]').waitFor()
  await origin.press('Shift+F10')
  await item(page,'加入集合').press('Enter')
  assert(await page.getByRole('menuitem',{name:/草稿.*已加入/}).isDisabled())
  await item(page,'摄影').click()
  await page.locator('main .membership').getByText('+1',{exact:true}).waitFor()
  await page.reload()
  await button(page,'草稿').locator('[data-icon=FolderOpen][data-color=blue]').waitFor()
  await button(page,'摄影').click()
  await origin.waitFor()
  await page.setViewportSize({width:390,height:660})
  const draft=button(page.locator('.quick-ranges'),'草稿')
  const ink=()=>draft.locator('.collection-mark').evaluate(el=>getComputedStyle(el).color)
  assert.equal(await ink(),'rgb(32, 88, 220)')
  await draft.click()
  assert.equal(await draft.getAttribute('aria-pressed'),'true')
  assert.equal(await ink(),'rgb(32, 88, 220)')
  await page.emulateMedia({colorScheme:'dark'})
  await page.locator('html[data-mode=dark]').waitFor()
  assert.equal(await ink(),'rgb(121, 167, 255)')
})

async function checkCollectionList(manager,count,label) {
  const list=manager.locator('.collection-list')
  const search=field(manager,'搜索集合')
  if (count) {
    await search.fill('')
    assert.equal(await list.locator('.collection-row').count(),count,label)
    assert.equal(await list.evaluate(el=>el.scrollHeight>el.clientHeight),count>10,label)
    if (count>10) {
      assert(await list.evaluate(el=>{
        el.scrollTop=el.scrollHeight
        const last=el.lastElementChild.getBoundingClientRect(), bounds=el.getBoundingClientRect()
        return ['auto','scroll'].includes(getComputedStyle(el).overflowY) &&
          el.scrollTop>0 && last.top>=bounds.top && last.bottom<=bounds.bottom
      }),label)
    }
    await search.fill('未命中')
  }
  const empty=list.getByText(count?'没有匹配的集合':'还没有集合',{exact:true})
  const metrics=await empty.evaluate(el=>{
    const range=document.createRange()
    range.selectNodeContents(el)
    const text=range.getBoundingClientRect()
    const list=el.parentElement, bounds=list.getBoundingClientRect()
    return {overflow:list.scrollHeight-list.clientHeight,
      fills:Math.abs(list.closest('[role=dialog]').getBoundingClientRect().bottom-bounds.bottom)<=1,
      visible:text.height>0 && text.top>=bounds.top && text.bottom<=bounds.bottom &&
        text.left>=bounds.left && text.right<=bounds.right,
      dx:text.x+text.width/2-bounds.x-bounds.width/2,
      dy:text.y+text.height/2-bounds.y-bounds.height/2}
  })
  assert.equal(metrics.overflow,0,label)
  assert.ok(metrics.fills && metrics.visible && Math.abs(metrics.dx)<=2 && Math.abs(metrics.dy)<=2,label+' '+JSON.stringify(metrics))
}

test('FB-003 管理集合 · 空态与无匹配文字完整居中，长列表只在内部滚动',async t=>{
  const page=await library(t)
  const manager=page.getByRole('dialog',{name:'管理集合'})
  const wide={width:1280,height:631}
  let created=0
  for (const count of [0,1,2,3,12]) {
    while (created<count) {
      const name='画册'+(++created)
      await button(page,'新建集合').click()
      await field(page,'集合名称').fill(name)
      await button(page,'创建集合').click()
      await button(page,name).waitFor()
    }
    await button(page,'管理集合').click()
    await manager.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
    await t.test(count+' 个集合',async()=>{
      for (const {width,height} of [wide,{width:831,height:480},{width:390,height:430},{width:360,height:320}]) {
        await page.setViewportSize({width,height})
        for (const colorScheme of ['light','dark']) {
          const label=width+' × '+height+' '+colorScheme
          await page.emulateMedia({colorScheme})
          await page.locator('html[data-mode='+colorScheme+']').waitFor()
          const box=await manager.boundingBox()
          assert.equal(box.x,width>=831?196:(width-box.width)/2,label)
          assert.ok(box.y>0 && Math.abs(box.y-(height-box.height)/2)<0.5,label)
          assert.ok(box.y+box.height<=height,label)
          assert.equal(await manager.evaluate(el=>el.scrollHeight-el.clientHeight),0,label)
          await checkCollectionList(manager,count,label)
          assert.equal((await manager.boundingBox()).height,box.height,label)
          assert.ok(box.height>=240 && box.height<=height-36,label)
        }
      }
    })
    await page.setViewportSize(wide)
    await button(manager,'关闭管理集合').click()
  }
})

test('R1 管理集合 · 右键指明对象，编辑与管理在同一层往返并保留检索',async t=>{
  const page=await library(t)
  await button(page,'新建集合').click()
  await field(page,'集合名称').fill('校样')
  await button(page,'创建集合').click()
  const group=button(page,'校样')
  await group.press('Shift+F10')
  const menu=page.getByRole('menu')
  assert.equal(Math.round((await menu.boundingBox()).width),196)
  assert(await menu.getByText('校样',{exact:true}).isVisible())
  assert(await item(menu,'全选集合资源').isDisabled())
  await page.keyboard.press('Escape')
  assert(await active(group))
  await page.emulateMedia({colorScheme:'dark'})
  await page.waitForFunction(()=>document.documentElement.dataset.mode==='dark')
  await button(page,'管理集合').click()
  const manager=page.getByRole('dialog',{name:'管理集合'})
  await checkDock(page,'管理集合')
  await field(manager,'搜索集合').fill('校')
  const edit=button(manager,'编辑集合 校样')
  await edit.click()
  assert.equal(await page.locator('[role=dialog][aria-modal=true]').count(),1)
  await checkDock(page,'编辑集合')
  await page.keyboard.press('Escape')
  assert.equal(await field(manager,'搜索集合').inputValue(),'校')
  assert(await active(edit))
})

test('R1 N1 · 标签管理、新建、子窗重命名与合并随侧栏断点切换停靠和居中',async t=>{
  const page=await library(t)
  await button(page,'新建标签').click()
  await checkDock(page,'新建标签')
  await field(page,'标签名称').fill('林间，山谷')
  await button(page,'创建标签').click()
  await button(page,'林间').waitFor()
  await page.emulateMedia({colorScheme:'dark'})
  await page.waitForFunction(()=>document.documentElement.dataset.mode==='dark')
  await button(page.locator('.sidebar'),'管理标签').click()
  const manager=page.getByRole('dialog',{name:'管理标签'})
  await checkDock(page,'管理标签')
  await button(manager,'重命名 林间').click()
  await checkDock(page,'重命名标签')
  await page.keyboard.press('Escape')
  await button(manager,'多选').click()
  await button(manager,'全选当前结果').click()
  await button(manager,'合并标签').click()
  await button(page,'确认合并').waitFor()
  await checkDock(page,'合并标签')
})

test('FB-010 · 标签编辑轻卡片、输入法保护、焦点循环与 X1 返回',async t=>{
  const page=await library(t)
  const add=button(page,'新建标签')
  await add.click()
  for (const title of ['新建标签','重命名标签']) {
    const rename=title==='重命名标签'
    if (rename) {
      await page.emulateMedia({colorScheme:'dark'})
      await page.locator('html[data-mode=dark]').waitFor()
      await button(page,'管理标签').click()
      await button(page,'重命名 海岸').click()
    }
    const editor=page.getByRole('dialog',{name:title,exact:true})
    const input=field(editor,'标签名称')
    const submit=button(editor,rename?'保存改名':'创建标签')
    const close=button(editor,'关闭'+title)
    assert(await active(input))
    const card=await editor.evaluate(async el=>{
      await Promise.all(el.getAnimations().map(a=>a.finished))
      const input=el.querySelector('input'), footer=el.querySelector('.collection-footer')
      return {width:el.getBoundingClientRect().width,pad:getComputedStyle(el).padding,
        border:getComputedStyle(footer).borderTopWidth,
        buttons:[...footer.querySelectorAll('button')].map(b=>b.offsetHeight),
        cancel:getComputedStyle(footer.querySelector('button')).borderTopWidth,
        height:input.parentElement.offsetHeight,outline:getComputedStyle(input).outlineStyle,
        shadow:getComputedStyle(input).boxShadow,glow:getComputedStyle(input.parentElement).boxShadow}
    })
    assert.equal(card.width,388)
    assert.equal(card.pad,'20px')
    assert.equal(card.border,'0px')
    assert.deepEqual(card.buttons,[31,31])
    assert.equal(card.cancel,'1px')
    assert.equal(card.height,36)
    assert.equal(card.outline,'none')
    assert.equal(card.shadow,'none')
    assert.match(card.glow,/0px 0px 0px 3px$/)
    const prefix=editor.getByText('#',{exact:true})
    assert(await prefix.evaluate(el=>el.getAttribute('aria-hidden')==='true' &&
      getComputedStyle(el).color===getComputedStyle(el.parentElement.querySelector('input')).caretColor))
    await page.keyboard.press('Shift+Tab')
    assert(await active(close))
    await page.keyboard.press('Shift+Tab')
    assert(await active(submit))
    await page.keyboard.press('Tab')
    assert(await active(close))
    await input.fill('岸'.repeat(41))
    await input.press('Enter')
    assert.equal(await input.getAttribute('aria-describedby'),'tag-edit-error')
    assert.match(await editor.getByRole('alert').textContent(),/40/)
    const next=rename?'海风':'海岸'
    await input.fill(next)
    assert.equal(await input.getAttribute('aria-describedby'),null)
    for (const extra of [{isComposing:true},{keyCode:229}]) {
      for (const key of ['Enter','Escape']) {
        await input.dispatchEvent('keydown',{key,...extra})
        assert(await active(input))
        assert.equal(await input.inputValue(),next)
        assert.equal(await page.getByRole('dialog',{name:'保存修改？'}).count(),0)
      }
    }
    await page.keyboard.press('Control+k')
    assert(await active(input))
    await input.press('Escape')
    const guard=page.getByRole('dialog',{name:'保存修改？'})
    await guard.waitFor()
    await page.keyboard.press('Escape')
    await guard.waitFor({state:'hidden'})
    assert(await active(input))
    assert.equal(await input.inputValue(),next)
    await submit.click()
    await editor.waitFor({state:'hidden'})
    if (rename) await button(page,'重命名 海风').waitFor()
    else await button(page,'海岸').waitFor()
  }
})

test('FB-010 · 管理标签区分全局空态与无匹配，查看全部复位搜索和筛选',async t=>{
  const page=await library(t)
  const manage=button(page,'管理标签')
  const dialog=page.getByRole('dialog',{name:'管理标签'})
  const showAll=button(dialog,'查看全部')
  const search=field(dialog,'搜索标签')
  async function empty(filtered) {
    const caption=dialog.getByText(filtered?'没有匹配的标签':'还没有标签',{exact:true})
    await caption.waitFor()
    assert.equal(await showAll.count(),filtered?1:0)
    for (const size of [{width:390,height:430},{width:1280,height:631}]) {
      await page.setViewportSize(size)
      const geometry=await dialog.evaluate(async el=>{
        await Promise.all(el.getAnimations().map(a=>a.finished))
        const list=el.querySelector('.collection-list'), area=list.getBoundingClientRect()
        const tabs=el.querySelector('.tag-types').getBoundingClientRect()
        const card=el.getBoundingClientRect()
        const icon=list.querySelector('svg')
        if (!icon) throw Error('标签空态缺少图标')
        const top=icon.getBoundingClientRect()
        const bottom=(list.querySelector('button') ?? list.querySelector('p')).getBoundingClientRect()
        return {overflow:list.scrollHeight-list.clientHeight,dy:(top.top+bottom.bottom-area.top-area.bottom)/2,
          fills:Math.abs(area.top-tabs.bottom)<=1 && Math.abs(card.bottom-area.bottom)<=1,
          visible:top.height>0 && top.top>=area.top && bottom.bottom<=area.bottom}
      })
      assert.equal(geometry.overflow,0)
      assert(geometry.fills && geometry.visible && Math.abs(geometry.dy)<=2,JSON.stringify(geometry))
    }
  }
  await manage.click()
  await empty(false)
  await page.keyboard.press('Escape')
  await button(page,'新建标签').click()
  await field(page,'标签名称').fill('海鸥')
  await button(page,'创建标签').click()
  await button(page,'海鸥').waitFor()
  await manage.click()
  await button(dialog,'仅用一次').click()
  await empty(true)
  await search.fill('高山')
  await showAll.click()
  assert.equal(await search.inputValue(),'')
  assert.equal(await button(dialog,'全部').getAttribute('aria-pressed'),'true')
  assert(await active(search))
  await button(dialog,'重命名 海鸥').waitFor()
  await search.fill('高山')
  await empty(true)
  await showAll.click()
  await button(dialog,'重命名 海鸥').waitFor()
})
