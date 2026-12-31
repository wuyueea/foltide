import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {dev, startHost} from '../../tools/host.mjs'
import {openLibrary} from '../../tools/browser.mjs'

const button=(root,name)=>root.getByRole('button',{name,exact:true})
const click=(root,name)=>button(root,name).click()
const dialog=(page,name)=>page.getByRole('dialog',{name,exact:true})
async function open(t,id=crypto.randomUUID(),create=true) {
  const host=await startHost(id,create)
  let closeContext
  t.after(async ()=>{await closeContext?.(); await host.stop()})
  const errors=[]
  const {page,close}=await openLibrary(host,true,async page=>{
    page.setDefaultTimeout(10000)
    page.on('pageerror',error=>errors.push(error.message))
    page.on('console',message=>{
      if (message.type()!=='error') return
      // Chrome reports the development host's desktop probe and deliberately rejected ZIPs.
      const path=message.location().url
      const expected=path===host.origin+'/api/desktop-resume' ? 404 : path===host.origin+'/api/backup/preview' ? 400 : 0
      if (!expected || !message.text().startsWith('Failed to load resource: the server responded with a status of '+expected+' ')) errors.push(message.text())
    })
    await page.context().route('**/*',route=>new URL(route.request().url()).origin===host.origin
      ? route.continue() : route.abort())
  },{locale:'en-US'})
  closeContext=close
  t.after(()=>assert.deepEqual(errors,[]))
  return {page,id,async stop(){await close();await host.stop()}}
}

test('R2-2b · system follows en-US, language switches in place and survives host restart',async t=>{
  const {page,id,stop}=await open(t)
  await page.locator('html[lang=en] .sidebar').waitFor()
  assert.equal(await page.title(),'Foltide')
  for (const name of ['Home','All Resources','Inbox','Recent','Pinned','Trash 0','Settings']) {
    await button(page,name).first().waitFor()
  }
  await click(page,'Settings')
  await page.evaluate(()=>{window.languageTest=true})
  const group=page.getByRole('group',{name:/^(Language|语言)$/})
  assert.equal(await button(group,'Follow System').getAttribute('aria-pressed'),'true')
  async function change(name,value,lang) {
    const saved=page.waitForResponse(r=>r.url().endsWith('/api/save-preferences'))
    await button(group,name).press('Enter')
    await page.locator('html[lang="'+lang+'"]').waitFor()
    assert.equal((await (await saved).json()).language,value)
    assert.equal(JSON.parse(await readFile(join(dev,'tests',id,'preferences.json'),'utf8')).language,value)
    assert.equal(await page.evaluate(()=>window.languageTest),true)
    assert.equal(await group.locator('[aria-pressed=true]').innerText(),value==='system'?'Follow System':name)
  }
  await change('English','en','en')
  await browserLanguage(page,'zh-CN')
  assert.equal(await page.locator('html').getAttribute('lang'),'en')
  await browserLanguage(page,'en-US')
  await change('简体中文','zh-CN','zh-CN')
  await button(page,'外观与布局').waitFor()
  await change('跟随系统','system','en')
  await change('简体中文','zh-CN','zh-CN')
  await page.reload()
  await button(page,'设置').waitFor()
  await stop()
  const next=await open(t,id,false)
  await click(next.page,'设置')
  assert.equal(await next.page.locator('html').getAttribute('lang'),'zh-CN')
  assert.equal(await button(next.page,'简体中文').getAttribute('aria-pressed'),'true')
})

async function browserLanguage(page,language) {
  await page.evaluate(language=>{
    Object.defineProperty(navigator,'languages',{configurable:true,value:[language]})
    window.dispatchEvent(new Event('languagechange'))
  },language)
}

const sizes=[[1280,631],[390,660],[390,480]]
async function layout(page,stage,action) {
  const problems=[]
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    await page.evaluate(async ()=>{
      await document.fonts.ready
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    })
    if (action) await action.click({trial:true})
    const overflow=await page.evaluate(()=>{
      const errors=[]
      const watch='html,body,#root,main,aside,nav,header,footer,section,form,fieldset,button,[role=dialog],[role=menu],[role=menuitem],[role=group],.tools,.settings-scroll,.settings-content,.collection-footer,.collection-fields,.rows,.facet-hot .truncate,.facet-tabs,.facet-foot,.bin-tabs,.inspector-title,.home-actions,.tag-panel,.key-guide,.chips'
      for (const node of document.querySelectorAll(watch)) {
        // Custom collections intentionally extend the horizontal quick switcher.
        if (node.matches('.quick-ranges:has([data-collection])')) {
          const end=node.querySelector('button:not([data-collection]):has(+ [data-collection])')
          if (end.offsetLeft+end.offsetWidth>node.clientWidth+1) errors.push('Built-in views overflow')
          continue
        }
        if (!node.clientWidth || node.closest('.sr-only')) continue
        if (node.scrollWidth>node.clientWidth+1 || node.matches('button') && node.scrollHeight>node.clientHeight+1)
          errors.push([node.className||node.tagName,node.innerText.slice(0,45),node.clientWidth,node.scrollWidth,node.clientHeight,node.scrollHeight])
      }
      const text=[document.body.innerText,...Array.from(document.querySelectorAll('[aria-label],[title],[placeholder],[aria-description]'),
        el=>['aria-label','title','placeholder','aria-description'].map(k=>el.getAttribute(k)).join(' '))].join('\n')
      const residual=text.replaceAll('简体中文','').match(/.{0,12}\p{Script=Han}.{0,12}|\b1 (?:items|resources|tags|collections)\b|\{\w+\}/gu)
      return [...errors,...residual??[]]
    })
    if (overflow.length) problems.push({stage,width,height,overflow})
  }
  await page.setViewportSize({width:1280,height:631})
  assert.deepEqual(problems,[],stage+' — overflow or untranslated text: '+JSON.stringify(problems))
}
async function library(t) {
  const {page}=await open(t)
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.getByText('Library is empty',{exact:true}).waitFor()
  return page
}
const field=(root,name)=>root.getByRole('textbox',{name,exact:true})

test('R2-2b · Home, Library, bilingual icon search, reserved names and tag merge',async t=>{
  const page=await library(t)
  await layout(page,'empty',button(page,'Save your first URL'))
  await click(page,'Home')
  await page.getByText('No pinned resources yet',{exact:false}).waitFor()
  await layout(page,'home',button(page,'Library'))
  await click(page,'Quick Collections')
  await layout(page,'shortcuts',button(page,'Go to Library'))
  await click(page,'Go to Library')
  await click(page,'New Collection')
  const form=dialog(page,'New Collection')
  await layout(page,'collection editor',button(form,'Create Collection'))
  const name=field(form,'Collection name')
  for (const reserved of ['All Resources','inbox','Recent','Pinned','TRASH']) {
    await name.fill(reserved)
    await click(form,'Create Collection')
    await form.getByText('This name is already in use. Choose another name.').waitFor()
  }
  await name.fill('Photos')
  await click(form,'All')
  assert.equal(await form.locator('.icon-grid button').count(),72)
  for (const term of ['相机','camera']) {
    await field(form,'Search icons').fill(term)
    await button(form,'Camera').waitFor()
  }
  await click(form,'Camera')
  await click(form,'Create Collection')
  await button(page,'Photos').waitFor()
  await button(page,'Manage Collections').first().click()
  await layout(page,'collections',button(page,'Close Manage Collections'))
  await click(page,'Close Manage Collections')
  await click(page,'New Tag')
  const tag=dialog(page,'New Tag')
  await field(tag,'Tag name').fill('Ocean, Coast')
  await layout(page,'new tag',button(tag,'Create Tag'))
  await click(tag,'Create Tag')
  await tag.waitFor({state:'hidden'})
  await button(page,'Manage Tags').first().click()
  const manager=dialog(page,'Manage Tags')
  await manager.getByRole('combobox').selectOption('byName')
  await layout(page,'tags',button(manager,'Select'))
  await click(manager,'Select')
  for (const name of ['Coast','Ocean']) await click(manager,'Select '+name)
  await layout(page,'tag selection',button(manager,'Merge Tags'))
  await click(manager,'Merge Tags')
  const merge=dialog(page,'Merge Tags')
  await layout(page,'merge',button(merge,'Confirm merge'))
  await click(merge,'Confirm merge')
  await merge.waitFor({state:'hidden'})
  assert.equal(await button(manager,'Rename Coast').count(),1)
  assert.equal(await button(manager,'Rename Ocean').count(),0)
})

test('R2-2b · collect, edit, filter, undo, restore and permanently delete',async t=>{
  const page=await library(t)
  await page.clock.install()
  await click(page,'Collect')
  const capture=dialog(page,'Save URL')
  await field(capture,'URL').fill('invalid')
  await click(capture,'Save')
  await page.getByText(/Enter a complete HTTP or HTTPS URL/).waitFor()
  await browserLanguage(page,'zh-CN')
  await page.getByText(/请输入完整的 HTTP 或 HTTPS 网址/).waitFor()
  assert.equal(await field(page,'网址').getAttribute('aria-invalid'),'true')
  assert.equal(await field(page,'网址').getAttribute('aria-describedby'),'capture-url-error')
  await browserLanguage(page,'en-US')
  assert.equal(await field(capture,'URL').inputValue(),'invalid')
  await field(capture,'URL').fill('https://example.test/coast')
  await field(capture,'Name').fill('Shore')
  await layout(page,'capture',button(capture,'Save'))
  await click(capture,'Save')
  const row=page.locator('main .resource').first()
  await row.locator('.view').click()
  await layout(page,'detail',button(page,'Edit'))
  await click(page,'Edit')
  await field(page,'Name').fill('Tide')
  await layout(page,'editing',button(page,'Done'))
  await click(page,'Done')
  await click(page,'Close details')
  await page.getByText('1 item',{exact:true}).first().waitFor()
  await click(page,'Filter')
  await click(page.getByRole('region',{name:'Filter resources'}),'Uncategorized')
  await layout(page,'filter',button(page,'View 1 item'))
  await click(page,'View 1 item')
  await layout(page,'chips',button(page,'Clear filters'))
  await click(page,'Clear filters')
  await click(page,'Select')
  await row.locator('.view').click()
  await layout(page,'selection',button(page,'More selection actions'))
  await click(page,'Exit selection (1)')
  async function trash() {
    await row.hover()
    await click(row,'More actions for Tide')
    const move=page.getByRole('menuitem',{name:'Move to Trash'})
    await move.click()
    await row.waitFor({state:'hidden'})
    await button(page,'Undo deletion').waitFor()
  }
  await trash()
  await page.mouse.move(1,1)
  await page.clock.fastForward(6000)
  await click(page,'Undo deletion')
  await trash()
  await page.mouse.move(1,1)
  await page.clock.fastForward(8500)
  await button(page,'Undo deletion').waitFor({state:'hidden'})
  await click(page,'Trash 1')
  await layout(page,'trash')
  await page.locator('.bin-row').hover()
  await click(page,'Restore Tide')
  await layout(page,'restore',button(page,'Confirm restore'))
  await click(page,'Confirm restore')
  await page.getByText('Trash is empty',{exact:true}).waitFor()
  await click(page,'All Resources')
  await trash()
  await click(page,'Trash 1')
  await click(page,'Empty Trash')
  await layout(page,'purge',button(page.getByRole('dialog'),'Cancel'))
  await click(page.getByRole('dialog'),'Cancel')
  await page.locator('.bin-row').hover()
  await click(page,'Delete permanently Tide')
  await page.getByText('Trash is empty',{exact:true}).waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
})

test('R2-2b · settings, snapshot confirmation, bookmark reasons and backup errors',async t=>{
  const page=await library(t)
  await click(page,'Settings')
  for (const section of ['Appearance & Layout','Browsing & Controls','Browser Extension','Desktop & Startup','About Foltide','Data Management']) {
    await click(page.locator('.settings-nav'),section)
    await page.getByRole('heading',{name:section,exact:true}).waitFor()
    await layout(page,section,button(page.locator('.settings-dest'),'Library'))
  }
  await click(page,'View snapshots')
  await click(page,'Create snapshot now')
  await button(page,'Restore snapshot…').first().click()
  await layout(page,'snapshot',button(page,'Replace and restore'))
  await click(page.getByRole('dialog'),'Cancel')
  const html='<DL><DT><A HREF="https://example.test/">A</A>\n<DT><A HREF="https://example.test/">B</A>\n<DT><A HREF="file:///bad">C</A></DL>'
  await page.getByLabel('Bookmarks HTML file').setInputFiles({name:'coast.html',mimeType:'text/html',buffer:Buffer.from(html)})
  const preview=dialog(page,'Import bookmarks')
  for (const category of ['Duplicates','Invalid']) await preview.locator('summary').filter({hasText:category}).click()
  await preview.getByText(/Duplicate in this file/).waitFor()
  await preview.getByText(/Use a valid HTTP or HTTPS URL without login details/).waitFor()
  await layout(page,'bookmarks',button(preview,'Cancel'))
  await click(preview,'Cancel')
  await page.route('**/api/import-bookmarks/preview',async route=>{
    const response=await route.fetch()
    const plan=await response.json()
    plan.invalid[0].reasonCode='future.invalid'
    plan.invalid[0].reason='New invalid reason'
    delete plan.duplicates[0].reasonCode
    plan.duplicates[0].reason='Legacy duplicate reason'
    await route.fulfill({response,json:plan})
  },{times:1})
  await page.getByLabel('Bookmarks HTML file').setInputFiles({name:'legacy.html',mimeType:'text/html',buffer:Buffer.from(html)})
  for (const reason of ['New invalid reason','Legacy duplicate reason']) {
    await preview.locator('li').filter({hasText:reason}).waitFor({state:'attached'})
  }
  await click(preview,'Cancel')
  const zip=()=>page.getByLabel('ZIP backup file').setInputFiles({name:'broken.zip',mimeType:'application/zip',buffer:Buffer.from('invalid')})
  await zip()
  await page.getByText(/Cannot read the backup. Check the ZIP format/).waitFor()
  for (const errorCode of ['future.unknown',undefined]) {
    const error=errorCode?'New server message':'Legacy server message'
    await page.route('**/api/backup/preview',route=>route.fulfill({status:400,json:{errorCode,error}}),{times:1})
    await zip()
    await page.getByText(error,{exact:true}).waitFor()
  }
})
