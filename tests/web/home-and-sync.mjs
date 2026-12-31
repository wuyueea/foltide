import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dev, env, startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'
import { iconProxy } from '../support/icon-proxy.mjs'

const uuid = ()=>crypto.randomUUID()
const button = (scope,name)=>scope.getByRole('button',{name,exact:true})
const names = page=>page.locator('main .resource a.name').allTextContents()
const defaults = {theme:'system',accent:'pine',density:'standard',homeCollectionsSide:'right',startView:'library'}

function client(host) {
  let token = host.ticket
  async function send(path,body={},headers={}) {
    return fetch(host.origin+'/api/'+path,{method:'POST',body:JSON.stringify(body),
      headers:{Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+token,...headers}})
  }
  async function post(path,body) {
    const response = await send(path,body)
    assert.equal(response.status,200,path)
    return response.json()
  }
  return {send,post,async connect(){ token = (await post('session')).token; return token }}
}

test('F1-B · 偏好只接受同源授权 JSON 和完整白名单，损坏时只读回退',async t=>{
  const id = uuid()
  const file = join(dev,'tests',id,'preferences.json')
  const host = await startHost(id,true)
  t.after(()=>host.stop())
  const {send,post,connect} = client(host)
  await connect()
  assert.equal((await send('desktop-resume',{})).status,404)
  assert.equal((await fetch(host.origin+'/')).headers.get('foltide-mode'),null)
  for (const path of ['preferences','save-preferences']) {
    const body = path==='preferences' ? {} : defaults
    for (const [headers,status] of [[{Authorization:''},401],[{Origin:'https://wrong.example'},403],[{'Content-Type':'text/plain'},403]])
      assert.equal((await send(path,body,headers)).status,status,path)
    assert.equal((await send(path,{...body,extra:true})).status,400)
    assert.equal((await send(path,{...body,extra:'x'.repeat(65536)})).status,413)
  }
  const initial = {...defaults,defaultsVersion:2,siteIconProxy:'direct'}
  assert.deepEqual(await post('preferences'),initial)
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),initial)
  assert.equal((await post('desktop/port-info')).configuredPort,12345)
  const dark = {...initial,theme:'dark'}
  await post('save-preferences',{...defaults,theme:'dark'})
  for (const field of Object.keys(defaults))
    assert.equal((await send('save-preferences',{...defaults,[field]:'unknown'})).status,400)
  for (const body of [{},null,{...defaults,Theme:'dark'}])
    assert.equal((await send('save-preferences',body)).status,400)
  assert.deepEqual(await post('preferences'),dark)
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),dark)
  await host.stop()
  await writeFile(file,'{"theme":')
  const restarted = await startHost(id)
  t.after(()=>restarted.stop())
  const next = client(restarted)
  await next.connect()
  assert.deepEqual(await next.post('preferences'),defaults)
  assert.equal(await readFile(file,'utf8'),'{"theme":')
  await next.post('save-preferences',defaults)
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')),defaults)
})

async function open(t,id,{host,token,icons={}}={}) {
  if (!host) {
    host = await startHost(id)
    t.after(()=>host.stop())
  }
  const browser = await openLibrary(host,true,async page=>{
    await page.emulateMedia({colorScheme:'light'})
    // Synthetic local cache hits only, with no website requests.
    const pictures = await page.evaluate(icons=>{
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#2957c8'
      ctx.fillRect(0,0,64,64)
      ctx.fillStyle = '#fff'
      ctx.fill(new Path2D('M12 46L31 10L31 46ZM35 46V21L52 46ZM10 50H54L48 55H16Z'))
      const result = {'atlas.example':canvas.toDataURL()}
      for (const [host,[size,color,shape]] of Object.entries(icons)) {
        canvas.width = canvas.height = size
        ctx.scale(size/64,size/64)
        ctx.fillStyle = color
        if (shape==='square') ctx.fillRect(0,0,64,64)
        else if (shape==='rounded') {
          ctx.beginPath()
          ctx.roundRect(0,0,64,64,6)
          ctx.fill()
        } else ctx.fill(new Path2D('M8 46L29 4V46ZM35 46V15L56 46ZM4 50H60L52 60H12Z'))
        result[host] = canvas.toDataURL()
      }
      return result
    },icons)
    await page.context().route('**/*',route=>{
      const url = new URL(route.request().url())
      if (url.href===host.origin+'/api/site-icon/read') {
        const value = route.request().postDataJSON().url
        const dataUrl = pictures[new URL(value).hostname]
        if (dataUrl) return route.fulfill({json:{url:value,dataUrl}})
      }
      if (url.origin===host.origin) return route.continue()
      if (url.hostname.endsWith('.example')) return route.fulfill({contentType:'text/plain',body:'Foltide navigation'})
      return route.abort()
    })
  },{token})
  t.after(browser.close)
  browser.page.setDefaultTimeout(6500)
  return {...browser,host,id}
}

async function library(t,preferences) {
  const id = uuid()
  const seed = await startHost(id,true)
  t.after(()=>seed.stop())
  const {post,connect} = client(seed)
  const items = []
  const token = await connect()
  if (preferences) await post('save-preferences',preferences)
  for (const title of ['潮汐表','航海图','观测站']) {
    const url = 'https://'+['harbor','atlas','harbor'][items.length]+'.example/port/%E6%B5%B7%2Fmap?map=1&zoom=2#'+items.length
    const {item} = await post('save',{op:uuid(),url})
    await post('edit',{op:uuid(),id:item.id,versions:{title:1,sourceName:1},values:{title,sourceName:'海岸周刊'}})
    items.push(item)
  }
  const {collection} = await post('organize',{op:uuid(),kind:'create',name:'港口',icon:'Folder',color:'blue'})
  const {tag} = await post('organize',{op:uuid(),kind:'create-tag',name:'气象'})
  const [old,map,station] = items.map(item=>item.id)
  for (const intent of [{kind:'add',collectionId:collection.id,resourceIds:[old,map]},
    {kind:'tag',tagId:tag.id,resourceIds:[old]},{kind:'pin',resourceIds:[old,station,map]}]) {
    const {preview} = await post('preview-organize',intent)
    await post('organize',{...intent,preview,op:uuid()})
  }
  // Exercise legacy preferences on a cold host before editing them.
  if (preferences) await seed.stop()
  const first = await open(t,id,preferences ? undefined : {host:seed,token})
  await button(first.page,'查看 潮汐表').waitFor()
  assert.equal(await button(first.page,'全部资源').getAttribute('aria-pressed'),'true')
  return {...first,items}
}

test('F1-B · 最近收藏按收藏时间倒序，编辑保序，删除后从最近收藏与首页消失',async t=>{
  const {page,items} = await library(t)
  await button(page,'最近收藏').click()
  const order = ['观测站','航海图','潮汐表']
  assert.deepEqual(await names(page),order)
  await button(page,'查看 潮汐表').press('Space')
  for (const name of ['首页','设置']) assert.ok(await button(page,name).isDisabled())
  await page.getByRole('button',{name:/退出选择/}).click()
  await button(page,'查看 潮汐表').click()
  await button(page,'编辑').click()
  await page.getByRole('textbox',{name:'备注'}).fill('旧记录补记')
  const refreshed = page.waitForResponse(r=>r.url().endsWith('/api/list'))
  await button(page,'完成').click()
  const edited = (await (await refreshed).json()).items.find(item=>item.id===items[0].id)
  assert.equal(edited.created,items[0].created)
  assert.equal(edited.note,'旧记录补记')
  await button(page,'编辑').waitFor()
  assert.deepEqual(await names(page),order)
  await button(page,'查看 潮汐表').press('Shift+F10')
  await page.getByRole('menuitem',{name:'移至回收站'}).click()
  await button(page,'撤销删除').waitFor()
  assert.equal(await page.getByRole('dialog',{name:'确认移至回收站'}).count(),0)
  await button(page,'查看 潮汐表').waitFor({state:'hidden'})
  assert.deepEqual(await names(page),order.slice(0,2))
  await page.getByRole('searchbox').fill('海岸 周刊')
  await button(page,'在全库搜索').click()
  assert.deepEqual(await names(page),order.slice(0,2))
  await button(page,'首页').click()
  await page.getByRole('searchbox').fill('潮汐表')
  await page.getByText('没有匹配的资源',{exact:true}).waitFor()
  assert.equal(await page.getByRole('link',{name:/潮汐表/}).count(),0)
})

async function opens(page,action,url) {
  const [popup] = await Promise.all([page.waitForEvent('popup'),action()])
  assert.equal(popup.url(),url)
  assert.equal(await popup.evaluate(()=>window.opener),null)
  await popup.close()
}

async function shot(page,name) {
  const scene = await page.locator('.home-scene').evaluate(async el=>{
    const image = new Image()
    image.src = getComputedStyle(el).backgroundImage.slice(5,-2)
    await image.decode()
    return {origin:new URL(image.src).origin,width:image.naturalWidth,src:image.src}
  })
  assert.equal(scene.origin,new URL(page.url()).origin)
  assert.ok(scene.width>=1280)
  if (process.env.HOME_EVIDENCE) await page.screenshot({
    path:join(process.env.HOME_EVIDENCE,name+'.png'),animations:'disabled',scale:'css',
  })
  return scene.src
}

test('B3 / R2-4 · 站标按主题补底或描边，列表、详情与首页低清图最多放大四分之一',async t=>{
  const icons = {
    'small.example':[16,'#008c80'], 'medium.example':[32,'#008c80'],
    'large.example':[48,'#008c80'], 'hd.example':[128,'#008c80'],
    'ink.example':[128,'#171717'], 'snow.example':[128,'#ffffff'],
    'pen.example':[16,'#171717'], 'round.example':[128,'#171717','rounded'],
    'coal.example':[128,'#171717','square'], 'milk.example':[128,'#fff','square'],
    'mini.example':[16,'#171717','square'],
  }
  const id = uuid()
  const seed = await startHost(id,true)
  t.after(()=>seed.stop())
  const {post,connect} = client(seed)
  const token = await connect()
  const resourceIds = []
  for (const host of Object.keys(icons)) {
    const {item} = await post('save',{op:uuid(),url:'https://'+host+'/'})
    resourceIds.push(item.id)
  }
  const {collection} = await post('organize',{op:uuid(),kind:'create',name:'帆船',icon:'Folder',color:'blue'})
  for (const intent of [{kind:'add',collectionId:collection.id,resourceIds},{kind:'pin',resourceIds}]) {
    const {preview} = await post('preview-organize',intent)
    await post('organize',{...intent,preview,op:uuid()})
  }
  const {page,host} = await open(t,id,{host:seed,token,icons})
  const errors = []
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',msg=>{ if (['error','warning'].includes(msg.type())) errors.push(msg.text()) })
  const row = name=>page.locator('main .resource').filter({has:page.locator('a[href="https://'+name+'.example/"]')})
  const tile = name=>page.locator('.home-grid a[href="https://'+name+'.example/"]')
  const quick = name=>page.locator('.quick-collections a[href="https://'+name+'.example/"]')
  async function measure(scope) {
    await scope.scrollIntoViewIfNeeded()
    const picture = scope.locator('.site-picture[data-low-res]')
    await picture.waitFor()
    return picture.evaluate(async el=>{
      // A fractional hover translation can perturb DOMRect during the narrow-window resize.
      await Promise.allSettled(el.getAnimations().filter(a=>a.transitionProperty==='transform').map(a=>a.finished))
      const img = el.querySelector('img')
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect(), image = img.getBoundingClientRect()
      const centered = Math.abs(box.x+box.width/2-image.x-image.width/2)<.1 &&
        Math.abs(box.y+box.height/2-image.y-image.height/2)<.1
      const base = getComputedStyle(el,'::before'), frame = getComputedStyle(el,'::after')
      return {size:[box.width,box.height,image.width,image.height],centered,
        clipped:style.overflow==='hidden' && parseFloat(style.borderRadius)>0,
        full:el.dataset.fullBleed,stroke:frame.boxShadow,
        overlay:frame.content!=='none' && frame.position==='absolute' && frame.inset==='0px' &&
          frame.width===style.width && frame.height===style.height &&
          frame.borderRadius===style.borderRadius && frame.pointerEvents==='none',
        background:style.backgroundColor,padding:style.padding,
        border:base.content!=='none' && parseFloat(base.borderWidth)>0 ? base.borderStyle : 'none'}
    })
  }
  function check(mark,slot,side) {
    assert.deepEqual(mark.size,[slot,slot,side,side])
    assert.ok(mark.centered)
    assert.ok(mark.clipped)
  }
  const none = 'rgba(0, 0, 0, 0)'
  async function framing(scope,slot,theme) {
    for (const [name,full,mode] of [['ink',false,'dark'],['snow',false,'light'],['round',false,'dark'],
      ['coal',true,'dark'],['milk',true,'light'],['mini',true,'dark']]) {
      const mark = await measure(scope(name))
      const padding = !full && theme===mode ? (slot===60 ? 6 : 2) : 0
      check(mark,slot,name==='mini' ? Math.min(20,slot) : slot-2*padding)
      assert.equal(mark.full,String(full),name)
      assert.equal(mark.padding,padding+'px',name)
      assert.equal(mark.background!==none,!!padding,name)
      if (full && theme===mode) {
        assert.ok(mark.overlay,name)
        assert.match(mark.stroke,/0px 0px 0px 1px inset/,name)
      } else assert.equal(mark.stroke,'none',name)
      if (full) assert.equal(mark.border,'none',name)
    }
  }
  const small = await measure(row('small'))
  assert.equal(page.url(),host.origin+'/')
  assert.match(await page.title(),/Foltide/)
  const snow = await measure(row('snow'))
  const color = await measure(row('hd'))
  await framing(row,28,'light')
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await page.locator('html[data-mode=dark]').waitFor()
  const ink = await measure(row('ink'))
  const bright = await measure(row('snow'))
  const colored = await measure(row('hd'))
  await framing(row,28,'dark')
  if (process.env.HOME_EVIDENCE) await page.screenshot({
    path:join(process.env.HOME_EVIDENCE,'icons-library.png'),scale:'css',animations:'disabled',
  })
  await button(page,'首页').click()
  const low = await measure(tile('small'))
  const high = await measure(tile('hd'))
  await shot(page,'icons-dark')
  check(small,28,20)
  check(low,60,20)
  check(high,60,60)
  assert.equal(low.border,'solid')
  assert.equal(low.background,await page.locator('.home-search').evaluate(el=>getComputedStyle(el).backgroundColor))
  assert.deepEqual([color,bright,colored,high].map(mark=>mark.background),[none,none,none,none])
  for (const backed of [ink,snow]) {
    assert.notEqual(backed.background,none)
    assert.notEqual(backed.background,'rgb(255, 255, 255)')
    assert.equal(backed.padding,'2px')
    check(backed,28,24)
  }
  assert.notEqual(ink.background,snow.background)
  assert.equal((await measure(tile('pen'))).background,ink.background)
  check(await measure(tile('ink')),60,48)
  check(await measure(tile('medium')),60,40)
  check(await measure(tile('large')),60,60)
  await button(page,'快捷集合').click()
  await button(page,'帆船').click()
  check(await measure(quick('small')),17,17)
  for (const mode of ['dark','light']) {
    await page.emulateMedia({colorScheme:mode,reducedMotion:'reduce'})
    await page.locator('html[data-mode='+mode+']').waitFor()
    await framing(tile,60,mode)
    await framing(quick,17,mode)
  }
  await page.getByRole('searchbox').fill('small')
  check(await measure(page.locator('.home-matches')),30,20)
  await page.getByRole('searchbox').press('Escape')
  await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'})
  await page.locator('html[data-mode=light]').waitFor()
  await tile('small').hover()
  await shot(page,'icons-light')
  check(await measure(tile('small')),60,20)
  assert.equal((await measure(tile('snow'))).background,snow.background)
  await page.mouse.move(0,0)
  await button(page,'快捷集合').click()
  await page.setViewportSize({width:390,height:660})
  await shot(page,'icons-narrow')
  check(await measure(tile('small')),55,20)
  await page.setViewportSize({width:1280,height:631})
  await button(page,'资源库').click()
  await button(page,'紧凑').click()
  check(await measure(row('small')),20,20)
  for (const mode of ['dark','light']) {
    await page.emulateMedia({colorScheme:mode,reducedMotion:'reduce'})
    await page.locator('html[data-mode='+mode+']').waitFor()
    await framing(row,20,mode)
  }
  await row('small').locator('.view').press('Shift+F10')
  check(await measure(page.locator('.u1-title')),20,20)
  await page.keyboard.press('Escape')
  await row('small').locator('.view').click()
  check(await measure(page.locator('.detail-site')),30,20)
  await button(page,'编辑').click()
  check(await measure(page.locator('.detail-site')),32,20)
  await button(page,'关闭详情').click()
  await button(page,'已固定').click()
  const grip = row('small').locator('.pin-grip')
  await grip.hover()
  const box = await grip.boundingBox()
  await page.mouse.down()
  await page.mouse.move(box.x+70,box.y+10)
  check(await measure(page.locator('.pin-preview')),29,20)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(errors,[])
})

test('F1-B · 首页手动固定、跨字段键盘直达、全库结果与不推移布局的快捷集合',async t=>{
  const {page,items} = await library(t)
  await button(page,'首页').click()
  const search = page.getByRole('searchbox')
  assert.equal(await page.locator('.top,.sidebar,.home-matches').count(),0)
  const pins = page.getByRole('region',{name:'已固定'}).getByRole('link')
  await pins.last().locator('img').waitFor()
  assert.equal((await pins.last().locator('img').boundingBox()).width,60)
  assert.equal(await pins.first().locator('.fallback').textContent(),'潮')
  await page.mouse.move(0,0)
  const light = await shot(page,'light')
  await button(page,'收藏').click()
  await page.getByRole('dialog',{name:'收藏网址'}).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  assert.ok(await search.evaluate(input=>input===document.activeElement))
  await search.fill('海')
  assert.equal(await page.locator('.home-matches mark').first().textContent(),'海')
  await search.press('Escape')
  assert.equal(await page.locator('.home-matches').count(),0)
  assert.deepEqual(await pins.locator('strong').allTextContents(),['潮汐表','观测站','航海图'])
  assert.equal((await pins.first().locator('.site').boundingBox()).width,60)
  await opens(page,()=>pins.nth(1).click(),items[2].url)
  const before = await Promise.all([search.boundingBox(),pins.first().boundingBox()])
  const toggle = button(page,'快捷集合')
  await toggle.click()
  const panel = page.getByRole('region',{name:'快捷集合'})
  assert.ok((await panel.boundingBox()).x>640)
  const group = button(panel,'港口')
  const link = panel.getByRole('link',{name:'潮汐表'})
  assert.equal(await group.getAttribute('aria-expanded'),'false')
  assert.equal(await panel.locator('a').count(),0)
  await shot(page,'light-collapsed')
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  await page.locator('html[data-mode="dark"]').waitFor()
  assert.notEqual(await shot(page,'dark'),light)
  assert.deepEqual(await Promise.all([search.boundingBox(),pins.first().boundingBox()]),before)
  const arrow = group.locator(':scope > svg:last-child')
  const opacity = ()=>arrow.evaluate(el=>getComputedStyle(el).opacity)
  const touch = await page.evaluate(()=>matchMedia('(hover:none)').matches)
  assert.equal(await opacity(),touch?'1':'0.5')
  await group.hover()
  assert.equal(await opacity(),'1')
  await group.click()
  await page.mouse.move(0,0)
  assert.equal(await group.getAttribute('aria-expanded'),'true')
  assert.equal(await opacity(),touch?'1':'0.85')
  assert.equal(await arrow.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).a),-1)
  await shot(page,'dark-expanded')
  await toggle.press('Tab')
  assert.ok(await group.evaluate(el=>el.matches(':focus-visible')))
  assert.equal(await opacity(),'1')
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'no-preference'})
  await opens(page,()=>link.click(),items[0].url)
  await group.click()
  assert.equal(await link.count(),0)
  await group.click()
  await link.waitFor()
  assert.equal(await page.getByRole('button',{name:/固定快捷集合|进入集合/}).count(),0)
  assert.equal(await group.innerText(),'港口')
  await page.keyboard.press('Escape')
  assert.equal(await panel.count(),0)
  assert.ok(await toggle.evaluate(el=>el===document.activeElement))
  await toggle.click()
  await search.click()
  assert.ok(await panel.isVisible())
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition',{text:'hai',selectionStart:3,selectionEnd:3})
  for (const key of ['ArrowDown','Enter']) await search.dispatchEvent('keydown',{key,keyCode:229,isComposing:true})
  assert.equal(await page.getByRole('listbox').count(),0)
  await cdp.send('Input.insertText',{text:'海岸'})
  assert.equal(await page.getByRole('option').count(),3)
  await search.press('ArrowUp')
  assert.match(await page.getByRole('option',{selected:true}).innerText(),/潮汐表/)
  await cdp.send('Input.imeSetComposition',{text:'qi',selectionStart:2,selectionEnd:2})
  await search.dispatchEvent('keydown',{key:'Enter',keyCode:229,isComposing:true})
  assert.equal(await page.getByRole('option').count(),3)
  await cdp.send('Input.insertText',{text:' 气象'})
  assert.equal(await page.getByRole('option').count(),1)
  await cdp.detach()
  await search.fill('海岸 港口 气象')
  assert.equal(await search.getAttribute('aria-activedescendant'),'home-result-0')
  await search.press('ArrowDown')
  await opens(page,()=>search.press('Enter'),items[0].url)
  await button(page,'查看全部 1 条结果').click()
  assert.equal(await page.getByRole('searchbox',{name:'在全部资源中搜索'}).inputValue(),'海岸 港口 气象')
  assert.deepEqual(await names(page),['潮汐表'])
  await button(page,'首页').click()
  await search.fill('港口')
  await button(page,'设置').click()
  await button(page.getByRole('navigation',{name:'主导航'}),'首页').click()
  assert.equal(await search.inputValue(),'港口')
  await button(page,'资源库').click()
  await button(page,'已固定').click()
  assert.deepEqual(await names(page),['潮汐表','观测站','航海图'])
  await button(page,'查看 潮汐表').press('Alt+ArrowDown')
  await page.locator('main .resource a.name').first().filter({hasText:'观测站'}).waitFor()
  await button(page,'首页').click()
  assert.deepEqual(await pins.locator('strong').allTextContents(),['观测站','潮汐表','航海图'])
})

test('F1-B · 独立设置即时应用，返回原范围，重启保留首页顺序、左侧集合和旧偏好',async t=>{
  const first = await library(t,{...defaults,accent:'indigo'})
  const {page} = first
  await button(page,'已固定').click()
  await button(page,'查看 潮汐表').press('Alt+ArrowDown')
  await page.locator('main .resource a.name').first().filter({hasText:'观测站'}).waitFor()
  await button(page,'港口').click()
  await page.getByRole('searchbox').fill('航海')
  await button(page,'设置').click()
  assert.equal(await page.locator('.top,.sidebar').count(),0)
  for (const name of ['浏览与操作','浏览器扩展','桌面与启动','数据管理','关于 Foltide','外观与布局']) {
    await button(page,name).click()
    assert.deepEqual(await page.locator('main h1').allTextContents(),[name])
  }
  assert.equal(await page.locator('.theme-preview').count(),3)
  assert.equal(await page.getByRole('button',{name:/靛蓝|松绿|恢复本页默认值/}).count(),0)
  const main = page.locator('main')
  await page.route('**/api/save-preferences',r=>r.fulfill({status:503}),{times:1})
  await button(main,'浅色').click()
  await page.getByRole('alert').filter({hasText:/偏好.*保存失败/}).waitFor()
  assert.equal(await page.locator('html').getAttribute('data-mode'),'light')
  for (const name of ['深色','紧凑单行','左侧','首页']) {
    const saved = page.waitForResponse(r=>r.url().endsWith('/api/save-preferences'))
    if (name==='首页') await button(page,'浏览与操作').click()
    const option = button(main.locator('.settings-content'),name)
    await option.click()
    assert.equal(await option.getAttribute('aria-pressed'),'true')
    assert.equal((await (await saved).json()).accent,'indigo')
  }
  await button(page.getByRole('navigation',{name:'主导航'}),'资源库').click()
  assert.equal(await page.getByRole('searchbox',{name:'在港口中搜索'}).inputValue(),'航海')
  assert.deepEqual(await names(page),['航海图'])
  assert.equal(await button(page,'紧凑').getAttribute('aria-pressed'),'true')
  await first.close()
  await first.host.stop()
  await assert.rejects(fetch(first.host.origin))
  const next = await open(t,first.id)
  assert.notEqual(first.profile,next.profile)
  assert.notEqual(first.context,next.context)
  const fresh = next.page
  await button(fresh,'快捷集合').waitFor()
  assert.equal(await fresh.locator('.top,.sidebar').count(),0)
  assert.equal(await fresh.locator('html').getAttribute('data-mode'),'dark')
  assert.equal(await fresh.locator('html').getAttribute('data-accent'),'pine')
  assert.deepEqual(await fresh.locator('.home-grid strong').allTextContents(),['观测站','潮汐表','航海图'])
  await button(fresh,'快捷集合').click()
  assert.ok((await fresh.getByRole('region',{name:'快捷集合'}).boundingBox()).x<640)
  await fresh.setViewportSize({width:390,height:660})
  await shot(fresh,'narrow-collapsed')
  await fresh.setViewportSize({width:390,height:480})
  await fresh.emulateMedia({reducedMotion:'reduce'})
  await shot(fresh,'narrow-left')
  await fresh.mouse.click(350,240)
  assert.equal(await fresh.getByRole('region',{name:'快捷集合'}).count(),0)
  assert.ok(await button(fresh,'快捷集合').evaluate(el=>el===document.activeElement))
  await button(fresh,'快捷集合').click()
  const quick = fresh.getByRole('region',{name:'快捷集合'})
  assert.equal(await quick.locator('a').count(),0)
  await button(quick,'港口').click()
  await opens(fresh,()=>quick.getByRole('link',{name:'潮汐表'}).click(),first.items[0].url)
  await fresh.keyboard.press('Control+k')
  assert.equal(await fresh.getByRole('region',{name:'快捷集合'}).count(),0)
  await fresh.getByRole('searchbox').fill('海岸')
  await fresh.setViewportSize({width:780,height:320})
  await fresh.keyboard.press('ArrowUp')
  await shot(fresh,'short-search')
  await opens(fresh,()=>fresh.keyboard.press('Enter'),first.items[0].url)
  const all = await button(fresh,'查看全部 3 条结果').boundingBox()
  assert.ok(all.y+all.height<=320)
  await fresh.keyboard.press('Escape')
  await fresh.setViewportSize({width:390,height:480})
  await shot(fresh,'narrow')
  await button(fresh,'资源库').click()
  const selector = fresh.getByRole('combobox',{name:'切换资源范围'})
  await selector.selectOption('recent')
  assert.equal(await button(fresh,'紧凑').getAttribute('aria-pressed'),'true')
  await selector.selectOption('settings')
  await button(fresh.getByRole('navigation',{name:'主导航'}),'资源库').click()
  assert.equal(await selector.inputValue(),'recent')
  await selector.selectOption('home')
  await button(fresh,'快捷集合').waitFor()
})

// Use an independently paired extension and a second HTTP caller for operations
// reserved for the web channel. No page reload or UI write drives the readback.
async function liveLibrary(t, png) {
  const proxy = png ? await iconProxy(t,png) : {}
  const previous = {...env}
  let host
  try {
    Object.assign(env,proxy)
    host = await startHost(uuid(),true)
  } finally {
    for (const key of Object.keys(proxy)) {
      if (key in previous) env[key]=previous[key]
      else delete env[key]
    }
  }
  t.after(()=>host.stop())
  let authorization
  const reads = []
  const browser = await openLibrary(host,true,page=>{
    page.on('request',req=>{
      const path = new URL(req.url()).pathname
      if (path==='/api/list') authorization=req.headers().authorization
      if (path.startsWith('/api/')) reads.push(path.slice(5))
    })
  })
  t.after(browser.close)
  const {page} = browser
  page.setDefaultTimeout(6500)
  await page.getByText('资源库为空',{exact:true}).waitFor()
  await page.evaluate(()=>{
    window.interruptions=[]
    new MutationObserver(records=>{
      for (const {addedNodes} of records) for (const node of addedNodes)
        if (node.nodeType===1 && (node.matches('.search-feedback,[role=alert]') ||
          node.textContent.includes('正在刷新资源库'))) window.interruptions.push(node.textContent)
    }).observe(document.body,{childList:true,subtree:true})
  })
  const web = client({...host,ticket:authorization.slice('Bearer '.length)})
  if (png) await web.post('save-preferences',{...defaults,siteIconProxy:'system'})
  const {code} = await web.post('extension/pairing-code')
  const origin = 'chrome-extension://'+'b'.repeat(32)
  const paired = await web.send('ext/pair',{code},{Origin:origin,Authorization:''})
  assert.equal(paired.status,200)
  const {token,libraryId} = await paired.json()
  async function ext(path,body) {
    const reply = await web.send('ext/'+path,{libraryId,...body},{Origin:origin,Authorization:'Bearer '+token})
    assert.equal(reply.status,200,path)
    return reply.json()
  }
  const capture = (title,extra={})=>ext('capture',{op:uuid(),title,url:'https://tide.example/'+uuid(),...extra})
  const focus = ()=>page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  return {page,reads,post:web.post,ext,capture,focus}
}

test('B5 · 可见轮询接收扩展收藏，切回更新归属、首页固定项和已缓存站标',async t=>{
  let png
  const {page,reads,post,ext,capture,focus} = await liveLibrary(t,()=>png)
  const url = 'http://ink.example.com/notes?color=blue#ink'
  async function confirm(color) {
    png = Buffer.from(await page.evaluate(color=>{
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')
      ctx.fillStyle=color
      ctx.fillRect(8,8,48,48)
      return canvas.toDataURL().split(',')[1]
    },color),'base64')
    const {ticket} = await ext('site-icon',{url})
    return (await ext('site-icon/confirm',{url,ticket})).dataUrl
  }
  const black = await confirm('black')
  const {item} = await capture('墨迹',{url})
  // No focus event here. A visible, idle page must notice both counters itself.
  const ink = page.locator('main .site-picture[data-contrast-dark=true] img')
  await ink.waitFor()
  assert.equal(await ink.getAttribute('src'),black)
  await ext('capture',{url,op:uuid(),expectedId:item.id,newCollections:['纸本'],newTags:['墨色'],inbox:true})
  const pin = {kind:'pin',resourceIds:[item.id]}
  const {preview} = await post('preview-organize',pin)
  await post('organize',{...pin,preview,op:uuid()})
  await focus()
  await button(page,'纸本').waitFor({timeout:1500})
  for (const name of ['纸本','墨色','收集箱','已固定'])
    assert.equal(await button(page,name).locator('small').innerText(),'1')
  await button(page,'首页').click()
  await button(page,'快捷集合').click()
  await button(page,'纸本').click()
  const tile = page.locator('.home-grid a').filter({hasText:'墨迹'})
  const quick = page.locator('.quick-collections a').filter({hasText:'墨迹'})
  for (const link of [tile,quick]) await link.locator('[data-contrast-dark=true]').waitFor()
  reads.length=0
  const white = await confirm('white')
  assert.notEqual(black,white)
  await focus()
  for (const link of [tile,quick]) {
    const img = link.locator('[data-contrast-dark=false][data-contrast-light=true] img')
    await img.waitFor()
    assert.equal(await img.getAttribute('src'),white)
  }
  assert.equal(reads.filter(path=>path==='site-icon/read').length,1)
  assert.equal(reads.includes('list'),false)
  const next = await capture('拓片',{newCollections:['纸本']})
  const target = {kind:'pin',resourceIds:[next.item.id]}
  await post('organize',{...target,op:uuid(),preview:(await post('preview-organize',target)).preview})
  await focus()
  for (const selector of ['.home-grid','.quick-collections'])
    await page.locator(selector+' a').filter({hasText:'拓片'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.interruptions),[])
})

test('B5 · 更新保留范围、搜索、筛选、阅读位置与焦点，不扩大选区或覆盖草稿',async t=>{
  const {page,post,capture,focus} = await liveLibrary(t)
  const add = title=>capture(title,{newCollections:['手记'],inbox:true})
  const {item} = await add('潮汐原稿')
  for (let i=1;i<=20;i++) await add('潮汐 '+i)
  await focus()
  await button(page,'查看 潮汐 20').waitFor()
  await button(page,'收集箱').click()
  await button(page,'筛选').click()
  const panel = page.getByRole('region',{name:'筛选资源'})
  await button(panel.getByRole('group',{name:'筛选集合'}),'手记').click()
  await button(panel,'关闭筛选').click()
  const input = page.getByRole('searchbox')
  await input.fill('潮汐')
  await input.press('Escape')
  await input.focus()
  const list = page.locator('main .rows')
  await list.evaluate(el=>el.scrollTop=320)
  await page.waitForFunction(()=>document.querySelector('main .rows').scrollTop>300)
  const anchor = button(page,'查看 潮汐 12')
  const before = await anchor.boundingBox()
  await capture('潮汐无集合',{inbox:true})
  await add('潮汐新增')
  await focus()
  await button(page,'查看 潮汐新增').waitFor({state:'attached'})
  assert.equal(await button(page,'收集箱').getAttribute('aria-pressed'),'true')
  assert.deepEqual(await input.evaluate(el=>[el.value,el===document.activeElement]),['潮汐',true])
  assert.ok(!(await names(page)).includes('潮汐无集合'))
  assert.ok(Math.abs((await anchor.boundingBox()).y-before.y)<2)
  await anchor.press('Space')
  await add('潮汐未选')
  await focus()
  await page.getByRole('checkbox',{name:'勾选 潮汐未选'}).waitFor({state:'attached'})
  assert.deepEqual(await list.locator('input:checked').evaluateAll(nodes=>nodes.map(n=>n.ariaLabel)),['勾选 潮汐 12'])
  await button(page,'退出选择 (1)').click()
  await button(page,'查看 潮汐原稿').click()
  await button(page,'编辑').click()
  const note = page.getByRole('textbox',{name:'备注'})
  await note.fill('正在编辑的备注')
  await note.evaluate(el=>el.setSelectionRange(2,4,'backward'))
  await post('edit',{id:item.id,op:uuid(),versions:{note:item.versions.note},values:{note:'外部备注'}})
  await add('潮汐编辑中')
  await focus()
  await button(page,'查看 潮汐编辑中').waitFor({state:'attached'})
  assert.deepEqual(await note.evaluate(el=>[el.value,el===document.activeElement,el.selectionStart,el.selectionEnd,el.selectionDirection]),
    ['正在编辑的备注',true,2,4,'backward'])
  assert.deepEqual(await page.evaluate(()=>window.interruptions),[])
  await button(page,'完成').click()
  await button(page,'备注 已保存').getByText('外部备注',{exact:true}).waitFor()
  await button(page,'备注 本次修改').getByText('正在编辑的备注',{exact:true}).waitFor()
})

test('B5 · 跨过百项分组保留行焦点，收藏弹窗挡住在途读回，关闭后再同步',async t=>{
  const {page,post,capture,focus,reads}=await liveLibrary(t)
  const source={mapFolders:false,html:Array.from({length:99},(_,i)=>
    '<DT><A HREF="https://group.example/'+i+'">编号 '+i+'</A>').join('\n')}
  const {preview}=await post('import-bookmarks/preview',source)
  assert.equal((await post('import-bookmarks/apply',{...source,preview})).imported,99)
  await focus()
  const link=page.getByRole('link',{name:'编号 50',exact:true})
  await link.focus()
  await capture('跨组')
  await focus()
  await page.locator('main .row-group').first().waitFor({state:'attached'})
  assert.ok(await link.evaluate(node=>node===document.activeElement))

  let release
  const held=new Promise(resolve=>{release=resolve})
  t.after(release)
  await page.route('**/api/list',async route=>{
    const response=await route.fetch()
    await held
    await route.fulfill({response})
  },{times:1})
  const started=page.waitForRequest('**/api/list')
  await capture('稍后同步')
  await focus()
  await started
  await button(page,'收藏').click()
  const input=page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true})
  await input.waitFor()
  const done=page.waitForResponse('**/api/list')
  release()
  await done
  reads.length=0
  await focus()
  await page.waitForTimeout(2100)
  assert.equal(reads.includes('library-changes'),false)
  assert.equal(await page.locator('main .resource').count(),100)
  assert.ok(await input.evaluate(el=>document.activeElement===el))
  await input.press('Escape')
  await input.waitFor({state:'hidden'})
  await focus()
  await button(page,'查看 稍后同步').waitFor({state:'attached'})
})

test('B5 · 编辑期间他端回收再清理，草稿可见且能主动放弃后恢复同步',async t=>{
  const {page,post,capture,focus}=await liveLibrary(t)
  const {item}=await capture('在编资源')
  await focus()
  await button(page,'查看 在编资源').click()
  await button(page,'编辑').click()
  const note=page.getByRole('textbox',{name:'备注'})
  await note.fill('本页尚未提交的内容')
  async function check() {
    const read=page.waitForResponse('**/api/recycle-bin')
    await focus()
    await read
    await page.waitForTimeout(250)
    assert.deepEqual(await note.evaluate(el=>[el.value,el===document.activeElement]),['本页尚未提交的内容',true])
  }
  const body={kind:'delete',objectType:'resource',targetIds:[item.id],targetVersions:[item.version]}
  await post('delete',{...body,op:uuid(),preview:(await post('preview-delete',body)).preview})
  await check()
  const {preview}=await post('purge-preview',{mode:'empty'})
  await post('purge',{mode:'empty',confirm:true,preview})
  await capture('新收藏')
  await check()
  await button(page,'关闭详情').click()
  await button(page.getByRole('dialog'),'放弃修改').click()
  await note.waitFor({state:'hidden'})
  await focus()
  await button(page,'查看 新收藏').waitFor()
  assert.equal(await button(page,'查看 在编资源').count(),0)
})

test('B5 · 他端回收和永久清理后仍能同步，整库替换后旧页停止校验',async t=>{
  const {page,post,capture,focus,reads} = await liveLibrary(t)
  const {id} = await post('snapshots/create')
  await capture('待清理',{newCollections:['旧集合'],newTags:['旧标签']})
  await capture('保留')
  await focus()
  await button(page,'查看 待清理').waitFor()
  await button(page,'查看 待清理').press('Space')
  await button(page,'选择 保留').press('Space')
  const {items,collections,tags} = await post('list',{organization:true})
  for (const [objectType,row] of [['resource',items.find(item=>item.title==='待清理')],['collection',collections[0]],['tag',tags[0]]]) {
    const body = {kind:'delete',objectType,targetIds:[row.id],targetVersions:[row.version]}
    await post('delete',{...body,op:uuid(),preview:(await post('preview-delete',body)).preview})
  }
  await focus()
  await page.getByRole('button',{name:/^回收站\s*3$/}).waitFor()
  await button(page,'退出选择 (1)').waitFor()
  assert.equal(await page.getByRole('checkbox',{name:'勾选 保留'}).isChecked(),true)
  const {preview} = await post('purge-preview',{mode:'empty'})
  await post('purge',{mode:'empty',confirm:true,preview})
  await capture('后续新增')
  await focus()
  await page.getByRole('button',{name:/^回收站\s*0$/}).waitFor()
  await button(page,'退出选择 (1)').click()
  await button(page,'查看 后续新增').waitFor()
  assert.deepEqual(await page.evaluate(()=>window.interruptions),[])
  const snap = await post('snapshots/preview',{id})
  await post('snapshots/restore',{id,preview:snap.preview})
  await focus()
  await button(page,'重新进入').waitFor()
  reads.length=0
  await focus()
  await page.waitForTimeout(2200)
  assert.deepEqual(reads,[])
})
