import assert from 'node:assert/strict'
import {test} from 'node:test'
import {openLibrary} from '../../tools/browser.mjs'
import {startHost} from '../../tools/host.mjs'

const button = (page,name)=>page.getByRole('button',{name,exact:true})
const notices = page=>page.getByRole('region',{name:'操作通知'})

test('窄窗导航支持直接切换范围，抽屉退出回焦，管理集合不残留遮罩',async t=>{
  const page = await library(t)
  await page.setViewportSize({width:390,height:430})
  await button(page,'收藏第一个网址').waitFor()
  const open = button(page,'展开导航')
  const strip = page.getByRole('navigation',{name:'快捷范围'})
  await open.waitFor()
  assert.equal(await open.count(),1)
  assert.equal(await strip.evaluate(el=>getComputedStyle(el).height),'44px')
  await button(strip,'收集箱').click()
  await page.getByRole('heading',{name:'收集箱'}).waitFor()
  await open.press('Enter')
  const drawer = page.getByRole('dialog',{name:'导航',exact:true})
  await drawer.waitFor()
  await drawer.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
  assert.equal((await drawer.boundingBox()).width,225)
  await page.keyboard.press('Escape')
  await open.and(page.locator(':focus')).waitFor()
  await open.click()
  await button(drawer,'管理集合').click()
  await page.getByRole('dialog',{name:'管理集合'}).waitFor()
  assert.equal(await drawer.isVisible(),false)
  await page.keyboard.press('Escape')
  await open.and(page.locator(':focus')).waitFor()
  await open.click()
  await button(drawer,'新建集合').click()
  await page.getByRole('dialog',{name:'新建集合'}).waitFor()
  assert.equal(await drawer.isVisible(),false)
  await page.keyboard.press('Escape')
  await open.and(page.locator(':focus')).waitFor()
  await open.click()
  await button(drawer,'全部资源').click()
  await drawer.waitFor({state:'hidden'})
  await page.getByRole('heading',{name:'全部资源',exact:true}).waitFor()
  await page.setViewportSize({width:1280,height:631})
  await open.waitFor({state:'detached'})
  assert.equal(await open.count(),0)
  assert.ok(await button(page,'新建集合').isVisible())
  await button(page,'新建集合').click()
  await page.getByRole('dialog',{name:'新建集合'}).waitFor()
  await page.setViewportSize({width:390,height:430})
  await page.getByRole('button',{name:'展开导航',exact:true,includeHidden:true}).waitFor()
  await page.keyboard.press('Escape')
  await open.and(page.locator(':focus')).waitFor()
})
async function library(t,prepare) {
  const host = await startHost(crypto.randomUUID(),true)
  t.after(()=>host.stop())
  const {page,close} = await openLibrary(host,true,prepare)
  t.after(close)
  page.setDefaultTimeout(12000)
  return page
}

async function add(page,name) {
  await button(page,'收藏').click()
  await page.getByRole('textbox',{name:'网址',exact:true}).fill('https://shore.example/'+name)
  await page.getByRole('textbox',{name:'名称',exact:true}).fill(name)
  await button(page,'确认收藏').click()
  await button(page,'查看 '+name).waitFor()
}

async function recycle(page,name) {
  const view = button(page,'查看 '+name)
  await view.press('Shift+F10')
  await page.getByRole('menuitem',{name:'移至回收站'}).click()
  await view.waitFor({state:'hidden'})
}

for (const home of [false,true]) test('V1.2 · '+(home?'首页':'已有资源的列表')+'刷新慢时仍显示本次收藏成功',async t=>{
  const page=await library(t)
  if (home) await button(page,'首页').click()
  else await add(page,'旧港')
  const held=Promise.withResolvers()
  await page.route('**/api/list',route=>held.resolve(route),{times:1})
  await button(page,'收藏').click()
  await page.locator('#capture-url').fill('https://shore.example/harbour')
  await button(page,'确认收藏').click()
  const route=await held.promise
  try {
    await page.getByText('已收藏',{exact:true}).waitFor({timeout:3000})
    assert.ok(await page.getByText(/正在刷新资源库/).isVisible())
    assert.equal(await button(page,'收藏第一个网址').count(),0)
  } finally { await route.continue() }
  await page.getByText(/正在刷新资源库/).waitFor({state:'hidden'})
})

test('V1.2 · D 仅在资源库浏览列表切换密度，输入、组合键与浮层不接管',async t=>{
  const page=await library(t)
  await add(page,'浅滩')
  const row=button(page,'查看 浅滩')
  const density=()=>page.locator('.view-options [aria-pressed=true]').first().getAttribute('aria-label')
  await row.press('d')
  assert.equal(await density(),'紧凑')
  for (const key of ['Shift+d','Control+d','Alt+d','Meta+d']) {
    await row.press(key)
    assert.equal(await density(),'紧凑',key)
  }
  for (const extra of [{isComposing:true},{keyCode:229},{repeat:true}]) {
    await row.dispatchEvent('keydown',{key:'d',...extra})
    assert.equal(await density(),'紧凑')
  }
  await row.press('Shift+F10')
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('d')
  assert.equal(await density(),'紧凑')
  await page.keyboard.press('Escape')
  await row.press('f')
  await page.locator('.library-facets').waitFor()
  await button(page,'筛选').press('d')
  assert.equal(await density(),'紧凑')
  await page.keyboard.press('Escape')
  const search=page.getByRole('searchbox')
  await search.press('d')
  assert.equal(await search.inputValue(),'d')
  assert.equal(await density(),'紧凑')
  await search.fill('')
  await button(page,'新建集合').click()
  await button(page,'创建集合').press('d')
  await page.keyboard.press('Escape')
  assert.equal(await density(),'紧凑')
  await row.press('d')
  assert.equal(await density(),'标准')
  for (const name of ['首页','设置']) {
    await button(page,name).click()
    await button(page,'资源库').press('d')
    await button(page,'资源库').click()
    assert.equal(await density(),'标准')
  }
  await page.getByRole('button',{name:/^回收站/}).first().click()
  await page.getByRole('tab',{selected:true}).press('d')
  assert.equal(await density(),'标准')
})

test('V1.2 · 回收中间行聚焦后继，单项及批量删空释放焦点，不展开搜索建议',async t=>{
  const page=await library(t)
  const settled=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const empty=async()=>{
    await button(page,'收藏第一个网址').waitFor()
    await settled()
    assert.equal(await page.evaluate(()=>document.activeElement.tagName),'BODY')
    assert.equal(await page.locator('.search-suggestions').count(),0)
  }
  await add(page,'灯塔')
  await recycle(page,'灯塔')
  await empty()
  for (const name of ['细沙','浅滩','海岬']) await add(page,name)
  const views=page.locator('main .resource .view')
  const next=await views.nth(2).getAttribute('aria-label')
  await recycle(page,'浅滩')
  await settled()
  assert.equal(await page.evaluate(()=>document.activeElement.ariaLabel),next)
  await views.first().press('Control+a')
  await button(page,'批量更多操作').click()
  await page.getByRole('menuitem',{name:/移至回收站/}).click()
  await empty()
})

for (const mode of ['收藏','编辑']) test('V1.2 · 迟到的回收回执不抢走后续'+mode+'输入焦点',async t=>{
  const page=await library(t)
  for (const name of ['灯塔','沙滩','海岬']) await add(page,name)
  const pending=Promise.withResolvers(), release=Promise.withResolvers()
  await page.route('**/api/delete',async route=>{
    const response=await route.fetch()
    pending.resolve()
    await release.promise
    await route.fulfill({response})
  })
  const view=button(page,'查看 沙滩')
  await view.press('Shift+F10')
  await page.getByRole('menuitem',{name:'移至回收站'}).click()
  await pending.promise
  if (mode==='编辑') await button(page,'查看 海岬').click()
  await button(page,mode).click()
  const field=mode==='编辑' ? page.locator('#edit-note') : page.getByRole('textbox',{name:'名称',exact:true})
  await field.fill('保留输入')
  release.resolve()
  const receipt=page.getByRole('button',{name:'撤销删除',exact:true,includeHidden:true})
  await receipt.waitFor({state:'attached'})
  if (mode==='收藏') assert.equal(await receipt.isVisible(),false)
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  assert.equal(await field.evaluate(el=>document.activeElement===el),true)
  assert.equal(await field.inputValue(),'保留输入')
})

// Record the first frame during the DOM change, even on a slow test machine.
async function observeMotion(page) {
  await page.evaluate(()=>{
    window.framesSeen = []
    const seen = new WeakSet()
    new MutationObserver(()=>{
      for (const animation of document.getAnimations()) {
        if (seen.has(animation) || animation instanceof CSSTransition) continue
        seen.add(animation)
        const effect = animation.effect
        const first = effect.getKeyframes()[0]
        window.framesSeen.push({
          id:animation.id,target:effect.target, duration:effect.getTiming().duration,delay:effect.getTiming().delay,
          start:first.transform?.replace(/^translate\(/,'translateX(') || first.translate || first.scale,
        })
      }
    }).observe(document.body,{attributes:true,childList:true,subtree:true})
  })
  return async (selector,duration,start)=>page.evaluate(([selector,duration,start])=>
    window.framesSeen.some(frame=>frame.target.matches(selector) && frame.duration===duration &&
      (!start || frame.start===start)),[selector,duration,start])
}

test('FB-005 · 切页入场逐帧无根级溢出，极矮窗仍能滚动文档',async t=>{
  const page = await library(t)
  await add(page,'海峡')
  await add(page,'灯塔')
  await button(page,'首页').click()
  async function enter(target,selector='#root') {
    await page.evaluate(selector=>{
      // Include the initial translate before the first animation frame advances.
      window.overflow = []
      const observer = new MutationObserver(()=>{
        const animation = document.querySelector(selector)?.getAnimations().find(a=>
          a.id==='library-enter' || a.animationName==='settings-page-enter')
        if (!animation) return
        observer.disconnect()
        function sample() {
          const root = document.documentElement
          window.overflow.push(Math.max(root.scrollHeight-innerHeight,innerWidth-root.clientWidth,
            document.body.scrollTop,window.scrollY))
          if (animation.playState==='running') requestAnimationFrame(sample)
          else window.sampled = true
        }
        sample()
      })
      window.sampled = false
      observer.observe(document.body,{childList:true,subtree:true})
    },selector)
    await target.press('Enter')
    await page.waitForFunction(()=>window.sampled)
    const overflow = await page.evaluate(()=>window.overflow)
    assert.ok(overflow.length>1 && Math.max(...overflow)<=0,selector+' 溢出量 '+overflow)
  }
  await enter(button(page,'资源库'))
  await page.setViewportSize({width:1280,height:300})
  await enter(button(page,'设置'),'.settings-page')
  await enter(button(page,'资源库'))
  await enter(page.getByRole('button',{name:/^回收站/}).first())
  await enter(button(page,'设置'),'.settings-page')
  await enter(button(page,'资源库'))
  await page.getByRole('tab',{name:/资源/}).waitFor()
  await button(page,'全部资源').click()
  await page.setViewportSize({width:390,height:240})
  assert.ok(await page.evaluate(()=>{
    window.scrollTo(0,document.documentElement.scrollHeight)
    return window.scrollY>0 && getComputedStyle(document.documentElement).overflowY!=='hidden'
  }))
})

test('首页、设置、资源库与回收站只在切换对应页面或分区时入场',async t=>{
  const page = await library(t)
  for (const name of ['灯塔','潮汐']) {
    await add(page,name)
    await button(page,'固定 '+name).press('Enter')
    await button(page,'取消固定 '+name).waitFor({state:'attached'})
  }
  const seen = await observeMotion(page)
  const clear = ()=>page.evaluate(()=>{ window.framesSeen=[] })
  const go = name=>button(page,name).press('Enter')
  await go('首页')
  assert.ok(await seen('.home-brand',215,'0px -4px'))
  assert.ok(await seen('.home-search',215,'0px 6px'))
  assert.deepEqual(await page.evaluate(()=>window.framesSeen.filter(f=>f.duration===215).map(f=>f.delay)),[0,20,50,67])
  await page.keyboard.press('Control+k')
  assert.ok(await page.getByRole('searchbox').evaluate(input=>input===document.activeElement))
  await go('设置')
  assert.ok(await seen('.settings-page',180,'scale(0.977) translateY(6px)'))
  assert.ok(await seen('.settings-content',185,'0px 5px'))
  await clear()
  await go('浏览与操作')
  assert.ok(await seen('.settings-content',185,'0px 5px'))
  assert.equal(await seen('.settings-page',180),false)
  await clear()
  await go('浏览与操作')
  assert.equal(await seen('.settings-content',185),false)
  await button(page.getByRole('navigation',{name:'主导航'}),'首页').press('Enter')
  assert.equal(await seen('.home-brand',215),false)
  await go('资源库')
  // Home schedules focus on the next frame. Finish that handoff before
  // sending shortcuts to another page in the same frame.
  await page.getByRole('searchbox').and(page.locator(':focus')).waitFor()
  assert.ok(await seen('#root',190,'0px 5px'))
  assert.equal(await seen('.rows',190),false)
  await clear()
  await go('最近收藏')
  assert.ok(await seen('.rows',190,'translateY(8px)'))
  assert.equal(await seen('#root',190),false)
  await clear()
  await page.getByRole('button',{name:/^回收站/}).first().press('Enter')
  assert.ok(await seen('#root',190,'0px 5px'))
  assert.ok(await seen('.tools',170,'0px -4px'))
  assert.equal(await seen('.bin-list',170),false)
  await clear()
  await page.getByRole('tab',{name:/资源/}).press('ArrowRight')
  await page.getByRole('tab',{name:/集合/,selected:true}).and(page.locator(':focus')).waitFor()
  assert.ok(await seen('.empty-result',170,'0px 4px'))
  assert.equal(await seen('#root',190),false)
  await clear()
  await page.getByRole('tab',{name:/集合/}).press('Enter')
  assert.equal(await seen('.empty-result',170),false)
  await page.getByRole('searchbox').fill('潮')
  assert.ok(await seen('.empty-result',170,'0px 4px'))
  await clear()
  await go('全部资源')
  assert.ok(await seen('#root',190,'0px 5px'))
  assert.equal(await seen('.rows',190),false)
  await clear()
  await page.emulateMedia({reducedMotion:'reduce'})
  await go('首页')
  await go('设置')
  await go('资源库')
  assert.equal(await seen('.home-brand',215) || await seen('.settings-page',180) ||
    await seen('.settings-content',185) || await seen('#root',190),false)
})

test('详情入场、连续切换与收起保持当前行和焦点，减动时立即到位',async t=>{
  const page = await library(t)
  for (const name of ['远洋','浅滩']) await add(page,name)
  const view = button(page,'查看 浅滩')
  const seen = await observeMotion(page)
  for (const width of [1280,390]) {
    await page.setViewportSize({width,height:width===1280 ? 631 : 430})
    for (const reduced of [false,true]) {
      await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'})
      await page.evaluate(()=>{window.framesSeen=[]})
      await view.press('Enter')
      const current=page.locator('.resource[data-current=true]')
      assert.deepEqual(await current.evaluate(el=>[
        getComputedStyle(el,'::before').content,getComputedStyle(el).borderRadius,
        getComputedStyle(el).boxShadow.includes('0px 0px 0px 1px inset'),
      ]),['none','6px',true])
      assert.equal(await seen('aside',width===1280?215:190,width===1280?'translateX(26px)':'translateX(35px)'),!reduced)
      assert.equal(await seen('aside .resource-detail',180,'translateY(6px)'),!reduced)
      assert.equal(await seen('.rows',205,'translateX(8px)'),!reduced && width===1280)
      assert.equal(await page.getByRole('button',{name:/^(上一项|下一项)$/}).count(),0)
      if (width===1280) {
        await button(page,'查看 远洋').press('Enter')
        await page.getByRole('heading',{name:'远洋'}).waitFor()
        assert.equal(await seen('aside .resource-detail',190,'translateY(5px)'),!reduced)
        await view.press('Enter')
      }
      await page.getByRole('heading',{name:'浅滩'}).waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await seen('.rows',205,'translateX(-8px)'),!reduced && width===1280)
      assert.ok(await view.evaluate(el=>el===document.activeElement))
    }
  }
})

test('范围、密度和筛选切换只反馈对应部分',async t=>{
  const page = await library(t)
  await add(page,'溪流')
  const seen = await observeMotion(page)
  await button(page,'最近收藏').click()
  assert.ok(await seen('.rows',190,'translateY(8px)'))
  assert.ok(await seen('h1',190,'translateY(4px)'))
  await button(page,'紧凑').click()
  assert.ok(await seen('.resource',218))
  assert.ok(await seen('.site',215))
  await button(page,'筛选').click()
  const panel = page.getByRole('region',{name:'筛选资源'})
  await button(panel,'未归类').click()
  assert.ok(await seen('.rows',190,'translateY(-9px)'))
  assert.ok(await seen('.result-count',225))
  await button(panel,'关闭筛选').click()
  await button(page,'清空筛选').click()
  assert.ok(await seen('.rows',190,'translateY(9px)'))
})

test('B4a · 密度过渡期间键盘打开末行菜单，列表不随动画滚动或误关菜单',async t=>{
  const page = await library(t)
  for (const name of ['潮汐','海风','晴空']) await add(page,name)
  const last = page.locator('.rows .resource').last()
  // Hold the last row mid-transition so keyboard timing is deterministic.
  await last.evaluate(row=>{
    const observer = new MutationObserver(()=>{
      const motion = row.getAnimations().find(a=>a.id==='library-enter' && a.effect.getTiming().duration===218)
      if (!motion) return
      observer.disconnect()
      motion.pause()
      motion.currentTime=40
      window.lastRowMotion=motion
    })
    observer.observe(row,{attributes:true})
  })
  await button(page,'紧凑').click()
  await page.waitForFunction(()=>window.lastRowMotion?.playState==='paused')
  const view=last.locator('.view')
  await view.press('Shift+F10')
  await page.getByRole('menu').waitFor()
  assert.equal(await page.evaluate(()=>window.lastRowMotion.playState),'finished')
  assert.equal(await page.locator('.rows').evaluate(node=>node.scrollTop),0)
  await page.keyboard.press('Escape')
  await view.and(page.locator(':focus')).waitFor()
})

test('FB-004 · 侧栏和抽屉收展空集合时标签不动，有集合时保留过渡并尊重减动',async t=>{
  const page = await library(t)
  await button(page,'收藏第一个网址').waitFor()
  await observeMotion(page)
  async function toggle(expectMotion) {
    const groups = button(page,'集合')
    const before = await groups.getAttribute('aria-expanded')
    await page.evaluate(()=>{window.framesSeen=[]})
    await groups.click()
    assert.equal(await groups.getAttribute('aria-expanded'),String(before==='false'),JSON.stringify(page.viewportSize()))
    const moved = await page.evaluate(()=>window.framesSeen.filter(f=>f.id==='library-enter' &&
      f.target.matches('.nav-block + .nav-block :is(.collection-heading,.nav-scroll)')).map(f=>f.target.classList[0]))
    assert.deepEqual(moved.sort(),expectMotion ? ['collection-heading','nav-scroll'] : [])
  }
  await toggle(false)
  await toggle(false)
  await button(page,'新建标签').click()
  await page.getByRole('textbox',{name:'标签名称'}).fill('溪谷')
  await button(page,'创建标签').click()
  await button(page,'溪谷').waitFor()
  await page.setViewportSize({width:390,height:430})
  await button(page,'展开导航').click()
  await toggle(false)
  await toggle(false)
  await button(page,'新建集合').click()
  await page.getByRole('textbox',{name:'集合名称'}).fill('山谷')
  await button(page,'创建集合').click()
  await button(page,'山谷').waitFor()
  await button(page,'展开导航').click()
  await toggle(true)
  await page.setViewportSize({width:1280,height:631})
  await button(page,'展开导航').waitFor({state:'detached'})
  await toggle(true)
  await page.emulateMedia({reducedMotion:'reduce'})
  await toggle(false)
})

test('标签标题紧跟集合，收起标签不改变标题位置，两区可独立收展',async t=>{
  const page = await library(t)
  for (let i=0;i<5;i++) {
    await button(page,'新建集合').click()
    await page.getByRole('textbox',{name:'集合名称'}).fill('山谷'+i)
    await button(page,'创建集合').click()
    await button(page,'山谷'+i).waitFor()
  }
  const seen = await observeMotion(page)
  const groups = button(page,'集合')
  const tags = button(page,'标签')
  const bottom = await page.locator('.collection-nav [data-collection]').last().boundingBox()
  const y = (await tags.boundingBox()).y
  await tags.press('Enter')
  assert.equal((await tags.boundingBox()).y,y)
  assert.ok(y-bottom.y-bottom.height<=14)
  await groups.press('Enter')
  assert.ok(await seen('.collection-heading',195,'0px 10px'))
  await tags.press('Enter')
  await groups.press('Enter')
  assert.ok(await seen('.collection-heading',195,'0px -10px'))
  assert.ok(await seen('.nav-scroll',190,'translateY(-6px)'))
  assert.ok(await seen('.nav-scroll',190,'translateY(-9px)'))
})

test('指针悬停列表内容、键盘焦点与滚动不改变滚动条底色',async t=>{
  const page = await library(t)
  for (const name of ['水纹','浅滩','流沙','滩涂','潮汐']) await add(page,name)
  await page.setViewportSize({width:1280,height:300})
  await page.mouse.move(1,1)
  const rows = page.locator('.rows')
  const color = target=>target.evaluate(el=>getComputedStyle(el).scrollbarColor)
  const idle = await color(rows)
  assert.notEqual(idle,'auto')
  await button(page,'查看 潮汐').hover()
  assert.equal(await color(rows),idle)
  await button(page,'查看 潮汐').focus()
  await page.mouse.wheel(0,50)
  await page.waitForFunction(()=>document.querySelector('.rows').scrollTop>0)
  assert.equal(await color(rows),idle)
  assert.equal(await color(page.locator('.nav-scroll').first()),idle)
  // The first row is now offscreen. Open a visible one.
  await button(page,'查看 流沙').press('Enter')
  assert.equal(await color(page.locator('aside')),idle)
})

test('FB-006 · 快速删除和撤销保持工作区与通知栈稳定，写入期间锁住撤销',async t=>{
  const page = await library(t,page=>page.clock.install())
  await add(page,'港湾')
  await add(page,'潮汐')
  // Keep the browser below the slow-write threshold even on a busy test host.
  await page.clock.pauseAt(new Date(Date.now()+1000))
  await button(page,'固定 港湾').press('Enter')
  // Sonner posts each new receipt in a zero-delay task. Keep the slow-write
  // clock frozen until the actual state change, then flush only that task.
  await page.locator('.resource [aria-label="已固定"]').waitFor()
  await page.clock.runFor(1)
  const undoPin = button(page,'撤销整理')
  await undoPin.and(page.locator(':enabled')).waitFor()
  await page.evaluate(()=>{
    const workspace = document.querySelector('.workspace')
    const top = workspace.getBoundingClientRect().top
    const log = window.writes = {banner:false,shift:false,hidden:false,locked:false,pinLocked:false}
    const stack = document.querySelector('[data-sonner-toaster]')
    window.lockedReceipts = new Set()
    new MutationObserver(()=>{
      for (const button of stack.querySelectorAll('[data-sonner-toast] button:disabled')) {
        window.lockedReceipts.add(button.getAttribute('aria-label'))
      }
      log.banner ||= !!document.querySelector('#root > .search-feedback')
      log.shift ||= workspace.getBoundingClientRect().top!==top
      log.hidden ||= !!document.querySelector('.notice-stack[hidden]')
      log.locked ||= !!document.querySelector('.result-note:not([inert]) button[aria-label="撤销删除"]:disabled')
      log.pinLocked ||= !!document.querySelector('.result-note:not([inert]) button[aria-label="撤销整理"]:disabled')
    }).observe(document.getElementById('root'),{attributes:true,childList:true,subtree:true})
  })
  await recycle(page,'潮汐')
  await page.clock.runFor(1)
  await button(page,'撤销删除').waitFor()
  assert.ok(await page.evaluate(()=>window.writes.pinLocked))
  assert.ok(await undoPin.isEnabled())
  await button(page,'撤销删除').click()
  await button(page,'查看 潮汐').waitFor()
  await page.clock.runFor(1)
  await notices(page).getByText('已撤销',{exact:true}).waitFor()
  await page.clock.runFor(301)
  assert.deepEqual(await page.evaluate(()=>window.writes),{banner:false,shift:false,hidden:false,locked:true,pinLocked:true})
  assert.deepEqual(await page.evaluate(()=>[...window.lockedReceipts].sort()),['撤销删除','撤销整理'])
  assert.ok(await undoPin.isEnabled())
})

test('FB-005/006 · 窄窗长标题恢复条可滚读，核对和重试按钮留在视口内',async t=>{
  const page = await library(t)
  const name = '山'.repeat(600)
  await add(page,name)
  await page.setViewportSize({width:390,height:430})
  await page.route('**/api/delete',route=>route.abort(),{times:1})
  await button(page,'查看 '+name).press('Shift+F10')
  await page.getByRole('menuitem',{name:'移至回收站'}).click()
  for (const label of ['重新核对','按原操作号重试']) {
    const action = button(page,label)
    await action.waitFor()
    const box = await action.boundingBox()
    assert.ok(box.y>=0 && box.y+box.height<=430,label)
    const summary = page.getByRole('status').filter({hasText:name})
    assert.ok(await summary.evaluate(el=>{
      el.scrollTop=el.scrollHeight
      return el.scrollTop>0 && getComputedStyle(el).overflowY==='auto'
    }))
    await action.click()
  }
  await button(page,'撤销删除').waitFor()
})

test('回收长标题只显示数量，撤销仍可核对原目标',async t=>{
  const page = await library(t)
  const name = '群山与湖泊'.repeat(8)
  await add(page,name)
  await recycle(page,name)
  const undo = button(page,'撤销删除')
  await undo.waitFor()
  assert.equal(await page.getByText('1 项资源已移至回收站',{exact:true}).count(),1)
  assert.equal(await undo.getAttribute('aria-description'),name)
  await undo.click()
  await button(page,'查看 '+name).waitFor()
  await notices(page).getByText('已撤销',{exact:true}).waitFor()
})

test('回收和固定按完成顺序叠放，悬停展开，键盘逐条独立撤销',async t=>{
  const page = await library(t)
  for (const title of ['礁石','浪花','海湾']) await add(page,title)
  await recycle(page,'礁石')
  await button(page,'查看 浪花').hover()
  await button(page,'固定 浪花').click()
  await button(page,'撤销整理').waitFor()
  await recycle(page,'海湾')
  const stack = notices(page)
  const buttons = stack.getByRole('button')
  await page.mouse.move(1,1)
  await page.waitForTimeout(500)
  assert.deepEqual(await buttons.evaluateAll(els=>els.map(e=>e.getAttribute('aria-label'))),['撤销删除','撤销整理','撤销删除'])
  const widths = ()=>buttons.evaluateAll(els=>els.map(e=>Math.round(e.getBoundingClientRect().width)))
  const cards=stack.locator('[data-sonner-toast]:has(button)')
  assert.equal(await cards.count(),3)
  assert.deepEqual(await cards.getByRole('button').evaluateAll(nodes=>nodes.map(node=>node.title)),['海湾','已固定','礁石'])
  assert.deepEqual(await widths(),[40,38,36])
  await stack.hover()
  await page.waitForTimeout(500)
  assert.deepEqual(await widths(),[40,40,40])
  assert.equal(await cards.and(page.locator('[data-expanded=true]')).count(),3)
  await buttons.first().focus()
  await page.mouse.move(1,1)
  await page.keyboard.press('Tab')
  assert.equal(await button(page,'撤销整理').evaluate(el=>el===document.activeElement),true)
  await page.keyboard.press('Enter')
  await stack.getByText('已撤销',{exact:true}).waitFor()
  assert.equal(await button(page,'撤销删除').count(),2)
  await button(page,'查看 浪花').press('Control+z')
  await button(page,'查看 海湾').waitFor()
  // The refreshed row can arrive before the receipt retires its undo action.
  await button(page,'撤销删除').and(page.getByTitle('海湾',{exact:true})).waitFor({state:'detached'})
  const remaining = button(page,'撤销删除').and(page.locator(':enabled'))
  await remaining.waitFor()
  assert.equal(await remaining.getAttribute('aria-description'),'礁石')
  assert.equal(await button(page,'查看 礁石').count(),0)
  await remaining.press('Enter')
  await button(page,'查看 礁石').waitFor()
})

test('低窗侧滑详情保留顶栏与左边缘，关闭后焦点回到原行',async t=>{
  const page = await library(t)
  await add(page,'海边')
  await page.setViewportSize({width:390,height:430})
  const view = button(page,'查看 海边')
  await view.press('Enter')
  const detail = page.getByRole('dialog',{name:'资源详情'})
  await detail.waitFor()
  await detail.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)))
  assert.deepEqual(await detail.boundingBox(),{x:30,y:50,width:360,height:380})
  await page.mouse.click(360,22)
  assert.equal(await button(page,'确认收藏').count(),0)
  if (await detail.isVisible()) await page.keyboard.press('Escape')
  await detail.waitFor({state:'hidden'})
  await view.and(page.locator(':focus')).waitFor()
  assert.equal(await view.evaluate(el=>el===document.activeElement),true)
})

test('窄窗编辑底部操作常显，取消询问保留输入，完成回到详情',async t=>{
  const page = await library(t)
  await add(page,'潮汐')
  await page.setViewportSize({width:390,height:430})
  const view = button(page,'查看 潮汐')
  await view.click()
  const detail = page.getByRole('dialog',{name:'资源详情'})
  await detail.waitFor()
  await button(detail,'编辑').click()
  const title = detail.getByRole('textbox',{name:'名称',exact:true})
  await title.fill('潮汐表')
  const writes = []
  page.on('request',request=>{
    if (/\/api\/(edit|organize)$/.test(request.url())) writes.push(request.postDataJSON())
  })
  const inbox = detail.getByRole('checkbox',{name:'加入收集箱'})
  await inbox.click()
  await inbox.and(page.locator(':checked:enabled')).waitFor()
  assert.equal(await title.inputValue(),'潮汐表')
  assert.deepEqual(writes,[])
  const done = button(detail,'完成')
  const controls = await done.boundingBox()
  assert.ok(controls.y>=383 && controls.y+controls.height<=430)
  await button(detail,'取消').click()
  await page.getByRole('dialog',{name:/保存修改/}).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await title.inputValue(),'潮汐表')
  assert.ok(await inbox.isChecked())
  assert.deepEqual(writes,[])
  await done.click()
  await button(detail,'编辑').waitFor()
  assert.equal(writes.length,1)
  assert.equal(writes[0].values.title,'潮汐表')
  assert.equal(writes[0].links.inbox.active,true)
  await button(detail,'关闭详情').click()
  await button(page,'查看 潮汐表').and(page.locator(':focus')).waitFor()
})

test('首次读取等待时显示骨架，首次空库可直接收藏或前往书签导入',async t=>{
  let release
  const gate = new Promise(resolve=>{release=resolve})
  const page = await library(t,page=>page.route('**/api/list',async route=>{
    await gate
    await route.continue()
  },{times:1}))
  try {
    await page.getByText(/正在读取/).waitFor({state:'attached'})
    assert.equal(await page.getByRole('status',{name:'正在读取资源库'}).count(),1)
    assert.equal(await button(page,'收藏第一个网址').count(),0)
  } finally { release() }
  await button(page,'收藏第一个网址').waitFor()
  for (const width of [1280,390]) {
    await page.setViewportSize({width,height:width===390?660:631})
    const actions=page.locator('.empty-actions')
    await actions.waitFor()
    assert.ok(await actions.evaluate(el=>{
      const [a,b]=el.querySelectorAll('button')
      const box=el.parentElement
      return a.offsetTop===b.offsetTop && a.offsetLeft<b.offsetLeft &&
        getComputedStyle(a).color==='rgb(255, 255, 255)' &&
        parseFloat(getComputedStyle(box).paddingBottom)>parseFloat(getComputedStyle(box).paddingTop)
    }))
  }
  await button(page,'导入浏览器书签').click()
  await page.getByRole('heading',{name:'独立备份'}).waitFor()
  assert.equal(await button(page,'导入浏览器书签').isEnabled(),true)
})

test('普通收藏、固定及新建集合在右下角短时反馈，顶栏不常驻旧结果',async t=>{
  const page = await library(t)
  await add(page,'灯塔')
  const stack = notices(page)
  assert.equal(await stack.getByText('已收藏',{exact:true}).count(),1)
  assert.equal(await page.getByText(/已保存名称/).count(),0)
  await button(page,'查看 灯塔').hover()
  await button(page,'固定 灯塔').click()
  await stack.getByText('已固定',{exact:true}).waitFor()
  await button(page,'新建集合').click()
  await page.getByRole('textbox',{name:'集合名称'}).fill('沿岸')
  await button(page,'创建集合').click()
  await stack.getByText('已创建「沿岸」',{exact:true}).waitFor()
  await stack.getByText('已收藏',{exact:true}).waitFor({state:'hidden'})
  assert.equal(await button(page,'撤销整理').isEnabled(),true)
})

test('B4c · 条件移除后立即归焦，减动中断重排，空集合折叠与切页逐帧稳定',async t=>{
  const page=await library(t)
  await add(page,'沙洲')
  const panel=page.getByRole('region',{name:'筛选资源'})
  const chips=page.locator('.library-chips')
  for (const reduced of [false,true]) {
    await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'})
    await button(page,'筛选').press('Enter')
    await button(panel,'已固定').press('Enter')
    await button(panel,'收集箱').press('Enter')
    await button(panel,'关闭筛选').press('Enter')
    await chips.evaluate(strip=>{
      // Hold the actual animation so a timeout cannot masquerade as cancellation.
      window.chipMotion=null
      const observer=new MutationObserver(()=>{
        if (strip.querySelectorAll('.library-chip').length!==1) return
        observer.disconnect()
        queueMicrotask(()=>{
          const motion=strip.querySelector('.library-chip').getAnimations().find(a=>a.effect.getTiming().duration===225)
          motion?.pause()
          window.chipMotion=motion
        })
      })
      observer.observe(strip,{childList:true,subtree:true})
    })
    await button(chips,'移除条件 已固定').press('Enter')
    const next=button(chips,'移除条件 收集箱')
    await next.and(page.locator(':focus')).waitFor()
    assert.equal(await chips.locator('.library-chip').count(),1)
    assert.equal(await page.evaluate(()=>window.chipMotion?.playState==='paused'),!reduced)
    if (!reduced) await page.emulateMedia({reducedMotion:'reduce'})
    await page.waitForFunction(()=>!document.querySelector('.library-chips').getAnimations({subtree:true})
      .some(a=>a.effect.getTiming().duration===225))
    await next.press('Enter')
    await button(page,'筛选').and(page.locator(':focus')).waitFor()
    await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'})
    await page.evaluate(()=>{
      window.layoutFrames=[]
      window.sampling=true
      function record() {
        const root=document.documentElement
        const title=document.querySelector('.nav-block + .nav-block .collection-heading')
        const y=title?.getBoundingClientRect().top
        window.layoutFrames.push([y,root.scrollHeight-innerHeight,innerWidth-root.clientWidth])
        if (window.sampling) requestAnimationFrame(record)
      }
      record()
    })
    for (let i=0;i<2;i++) {
      await button(page,'集合').press('Enter')
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())))
    }
    // Page entry translates the entire root. Check absolute heading geometry
    // during folding, and root overflow throughout both operations.
    const folding=await page.evaluate(()=>window.layoutFrames.map(([y])=>y))
    assert.ok(folding.length>=3 && folding.every(y=>y===folding[0] && Number.isFinite(y)),JSON.stringify(folding))
    await button(page,'首页').press('Enter')
    await button(page,'资源库').press('Enter')
    await button(page,'集合').waitFor()
    const frames=await page.evaluate(async ()=>{
      await Promise.allSettled(document.querySelector('#root').getAnimations().map(a=>a.finished))
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
      window.sampling=false
      return window.layoutFrames
    })
    assert.ok(frames.length>=3)
    assert.ok(frames.every(([,h,w])=>h<=0 && w===0),JSON.stringify(frames))
  }
})

test('已固定键盘换位时有 225ms 重排，减少动态效果时直接到位',async t=>{
  const page = await library(t)
  for (const name of ['近岸','深海']) {
    await add(page,name)
    await button(page,'查看 '+name).hover()
    await button(page,'固定 '+name).click()
    await button(page,'取消固定 '+name).waitFor({state:'attached'})
  }
  await button(page,'已固定').click()
  const view = button(page,'查看 深海')
  for (const reduced of [false,true]) {
    await page.emulateMedia({reducedMotion:reduced?'reduce':'no-preference'})
    const key = reduced ? 'Alt+ArrowDown' : 'Alt+ArrowUp'
    const first = button(page,reduced?'查看 近岸':'查看 深海')
    await page.evaluate(()=>{
      window.motion = []
      const watch = new MutationObserver(()=>{
        for (const a of document.querySelector('main').getAnimations({subtree:true})) {
          if (a.effect.getKeyframes().some(frame=>frame.transform || frame.translate))
            window.motion.push(a.effect.getTiming().duration)
        }
      })
      watch.observe(document.querySelector('main'),{childList:true,subtree:true})
    })
    await view.press(key)
    await page.waitForFunction(label=>document.querySelector('main button[aria-label^="查看 "]')?.ariaLabel===label,await first.getAttribute('aria-label'))
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(()=>window.motion.includes(225)),!reduced)
    assert.ok(await view.evaluate(el=>el===document.activeElement))
  }
})

test('回收站按可用宽度逐级收起标签和集合，始终保留时间与恢复操作',async t=>{
  const page = await library(t)
  await add(page,'湾流')
  await recycle(page,'湾流')
  await page.getByRole('button',{name:/^回收站/}).first().click()
  const row = page.getByRole('listitem').filter({has:button(page,'查看 湾流')})
  await row.waitFor()
  const main = page.getByRole('main')
  for (const [width,columns,time] of [[1100,2,159],[760,1,146],[640,0,143],[390,0,82]]) {
    await page.setViewportSize({width:width+(width>=900?180:0),height:631})
    if ((await main.boundingBox()).width!==width) {
      await page.setViewportSize({width:width+180,height:631})
    }
    assert.equal((await main.boundingBox()).width,width)
    assert.equal(await row.locator('.bin-relations').evaluateAll(els=>els.filter(el=>getComputedStyle(el).display!=='none').length),columns)
    assert.equal((await row.locator('time').boundingBox()).width,time)
    await row.hover()
    await button(page,'恢复 湾流').click({trial:true})
  }
})

test('B4b · 收藏弹窗隐藏 Sonner 并拦截全局快捷键，关窗后仍按原操作号撤销',async t=>{
  const page=await library(t)
  await add(page,'灯塔')
  const writes=[]
  page.on('request',request=>{
    if (request.url().endsWith('/api/organize')) writes.push(request.postDataJSON())
  })
  await button(page,'固定 灯塔').press('Enter')
  const stack=page.locator('[data-sonner-toaster]')
  const undo=button(stack,'撤销整理')
  await undo.waitFor()
  assert.equal(await button(stack.locator('[data-sonner-toast]'),'撤销整理').count(),1)
  const trigger=button(page,'收藏')
  await trigger.press('Enter')
  const dialog=page.getByRole('dialog',{name:'收藏网址'})
  const close=button(dialog,'关闭收藏')
  await close.focus()
  assert.equal(await stack.isVisible(),false)
  await page.keyboard.press('Control+k')
  await page.keyboard.press('Control+z')
  assert.ok(await close.evaluate(node=>node===document.activeElement))
  assert.deepEqual(writes.map(w=>w.kind),['pin'])
  await page.keyboard.press('Escape')
  await trigger.and(page.locator(':focus')).waitFor()
  await undo.waitFor()
  await trigger.press('Control+z')
  await notices(page).getByText('已撤销',{exact:true}).waitFor()
  assert.deepEqual(writes.map(w=>w.kind),['pin','undo'])
  assert.equal(writes[1].originalId,writes[0].op)
})

test('B4b · 悬停和聚焦暂停撤销，菜单及只读详情不越过隐藏的回收操作',async t=>{
  const page=await library(t,page=>page.clock.install())
  for (const title of ['听潮','远山']) await add(page,title)
  const writes=[]
  page.on('request',request=>{
    if (request.url().endsWith('/api/organize')) writes.push(request.postDataJSON())
  })
  await button(page,'固定 听潮').press('Enter')
  const undo=button(page,'撤销整理')
  await undo.hover()
  await page.clock.fastForward(8500)
  await undo.focus()
  await page.mouse.move(1,1)
  await page.clock.fastForward(8500)
  assert.ok(await undo.isEnabled())
  const view=button(page,'查看 听潮')
  await view.press('Shift+F10')
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Escape')
  await view.and(page.locator(':focus')).waitFor()
  await recycle(page,'远山')
  const restore=button(page,'撤销删除')
  await restore.waitFor()
  await page.setViewportSize({width:680,height:510})
  await view.press('Enter')
  const sheet=page.getByRole('dialog',{name:'资源详情'})
  const close=button(sheet,'关闭详情')
  await close.press('Control+z')
  await page.clock.fastForward(8500)
  assert.deepEqual(writes.map(w=>w.kind),['pin'])
  await close.press('Escape')
  await restore.click()
  await button(page,'查看 远山').waitFor()
  await restore.waitFor({state:'detached'})
  await view.press('Enter')
  await close.press('Control+z')
  await page.locator('.resource [aria-label="已固定"]').waitFor({state:'detached'})
  assert.deepEqual(writes.map(w=>w.kind),['pin','undo'])
  assert.equal(writes[1].originalId,writes[0].op)
})

test('B4b · 短窗展开七条 Sonner 通知，Tab 滚到最早的撤销并只恢复该项',async t=>{
  const page=await library(t)
  await page.setViewportSize({width:1280,height:430})
  const names=Array.from({length:7},(_,i)=>'渡口'+i)
  for (const name of names) await add(page,name)
  for (const name of names) await recycle(page,name)
  const actions=button(notices(page),'撤销删除')
  await actions.nth(6).waitFor({state:'attached'})
  await actions.first().hover()
  await actions.first().focus()
  for (let i=0;i<names.length;i++) {
    if (i) await page.keyboard.press('Tab')
    const action=actions.nth(i)
    assert.equal(await action.getAttribute('title'),names[names.length-1-i])
    assert.ok(await action.evaluate(async node=>{
      await new Promise(requestAnimationFrame)
      const rect=node.getBoundingClientRect()
      const stack=node.closest('[data-sonner-toaster]').getBoundingClientRect()
      return node===document.activeElement && rect.top>=Math.max(0,stack.top) &&
        rect.bottom<=Math.min(innerHeight,stack.bottom)
    }),names[names.length-1-i])
  }
  await page.keyboard.press('Enter')
  await button(page,'查看 渡口0').waitFor()
  assert.equal(await page.locator('main .resource').count(),1)
})
