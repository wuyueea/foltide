import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,cp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {popupTools,until} from '../support/popup.mjs'

// Isolate just the production popup DOM and MV3 storage. The worker and the
// active tab are fixtures. Also check intrinsic sizing on a real action below.
test('Chrome 弹窗 · 草稿、增量归属、待处理和按需字段',async t=>{
  const dir = await mkdtemp(join(tmpdir(),'foltide-popup-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await cp(new URL('../../apps/browser-extension/',import.meta.url),dir,{recursive:true})
  await writeFile(join(dir,'worker.js'),[
    'chrome.runtime.onMessage.addListener((m,_,reply)=>{',
    '  chrome.storage.session.get(["fixture","sent"]).then(async({fixture,sent=[]})=>{',
    '    await chrome.storage.session.set({sent:[...sent,m]})',
    '    if (fixture?.hold===m.type) await new Promise(resolve=>{',
    '      function resume(changes) {',
    '        if (changes.fixture && !changes.fixture.newValue.hold) { chrome.storage.onChanged.removeListener(resume); resolve() }',
    '      }',
    '      chrome.storage.onChanged.addListener(resume)',
    '    })',
    '    reply(fixture?.[m.type] ?? (m.type==="consent"?{accepted:true}:{unauthorized:true,pending:[]}))',
    '  }); return true',
    '})',
  ].join('\n'))
  const context = await chromium.launchPersistentContext('',{channel:'chrome',headless:true,chromiumSandbox:true,
    ignoreDefaultArgs:['--disable-extensions'],locale:'zh-CN',args:['--lang=zh-CN','--enable-unsafe-extension-debugging','--disable-sync'],
    viewport:{width:364,height:590},deviceScaleFactor:1.5})
  t.after(()=>context.close())
  t.diagnostic('Chrome '+context.browser().version())
  const cdp = await context.browser().newBrowserCDPSession()
  const {id} = await cdp.send('Extensions.loadUnpacked',{path:dir})
  const page = context.pages()[0]
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',message=>{ if (message.type()==='error') errors.push(message.text()) })
  await context.route(/^https?:/,route=>{ errors.push('unexpected request'); return route.abort() })
  const url = 'https://lake.example/paths?q=1#one'
  await page.addInitScript(()=>{
    if (location.protocol!=='chrome-extension:') return
    window.calls = []
    chrome.i18n.getUILanguage = ()=>sessionStorage.language ?? 'zh-CN'
    const current = chrome.tabs.getCurrent.bind(chrome.tabs)
    chrome.tabs.getCurrent = async()=>{ calls.push('getCurrent'); return sessionStorage.language ? undefined : current() }
    chrome.tabs.query = async()=>{ calls.push('query'); return [{title:sessionStorage.language?'Pine forest':'山间的松林',url:sessionStorage.url}] }
    const session = chrome.storage.session
    window.setFixture = session.set.bind(session)
    for (const method of ['get','set','remove']) {
      const run = session[method].bind(session)
      session[method] = (...args)=>{ calls.push(method); return run(...args) }
    }
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
      if (!sessionStorage.allowed) throw Error()
      sessionStorage.copied = text
    }}})
  })
  await page.goto('chrome-extension://'+id+'/popup.html')
  page.setDefaultTimeout(10000)
  const $ = selector=>page.locator(selector)
  const ready = ()=>page.waitForFunction(()=>document.querySelector('#skeleton').hidden && !document.querySelector('#actions').inert)
  await ready()
  const choices = {collections:[{name:'摄影',id:'g',icon:'Camera',color:'blue'}],tags:[{name:'海边',id:'t'}]}
  const inspect = {origin:'http://127.0.0.1:42731',libraryId:'one',pending:[],choices,lookup:{state:'none'}}
  const fixture = {inspect,submit:{message:'服务暂时不可用'}}
  const open = async(address=url)=>{
    await page.evaluate(async({address,fixture})=>{
      sessionStorage.url = address
      await chrome.storage.session.set({fixture,sent:[]})
    },{address,fixture})
    await page.reload()
    await ready()
  }
  const snap = async name=>{
    if (process.env.POPUP_EVIDENCE)
      await $('body').screenshot({path:join(process.env.POPUP_EVIDENCE,name+'.png')})
  }
  const focused = ()=>page.evaluate(()=>document.activeElement.id)
  const background = selector=>$(selector).evaluate(el=>getComputedStyle(el).backgroundColor)
  const checkBorder = (selector,invalid)=>until(()=>$(selector).evaluate((el,invalid)=>{
    const warn=document.documentElement.dataset.theme==='dark'?'rgb(255, 156, 156)':'rgb(184, 52, 62)'
    return (getComputedStyle(el).borderColor===warn)===invalid
  },invalid),selector+' 校验边框')
  const checkInvalid = async(selector,description)=>{
    assert.equal(await $(selector).getAttribute('aria-invalid'),description?'true':null)
    assert.equal(await $(selector).getAttribute('aria-describedby'),description ?? null)
    if (description) assert.ok(await $('#'+description).isVisible())
  }
  const sent = type=>page.evaluate(async type=>(await chrome.storage.session.get('sent')).sent.filter(m=>m.type===type),type)
  const deep = 'https://lake.example/%e7%94%bb%E8%B0%B1%2F?q=%E4%B8%80%3F#%E6%B5%B7%23'
  const visible = 'https://lake.example/画谱%2F?q=一%3F#海%23'
  await t.test('首次告知 · 拒绝、刷新、存储失败或等待同意写入时均不读取页面和草稿',async()=>{
    const first = {consent:{accepted:false},'accept-consent':{error:'无法记录同意，请重试。'},inspect}
    const setup = fixture=>page.evaluate(fixture=>setFixture({fixture,sent:[]}),fixture)
    const reload = async fixture=>{
      await setup(fixture)
      await page.reload()
      await ready()
    }
    const calls = ()=>page.evaluate(()=>window.calls)
    try {
      await page.evaluate(url=>{sessionStorage.url=url},url)
      await reload({consent:{}})
      assert.match(await $('#formError').innerText(),/重新加载.*不要卸载/)
      assert.deepEqual(await calls(),[])
      await reload(first)
      assert.deepEqual(await calls(),[])
      assert.ok(await $('#menuToggle').isHidden() && await $('#capture').isHidden() && await $('#pair').isHidden())
      const notice = await $('#consent').innerText()
      for (const word of ['完整网址','标题','右键','来源','未加密的 HTTP','127.0.0.1','查重','待同步','令牌','配对和资源库标识','自动加密','HTTPS','图标'])
        assert.ok(notice.includes(word),word)
      const policy = page.getByRole('link',{name:'查看隐私政策'})
      assert.equal(await policy.getAttribute('href'),'https://github.com/wuyueea/foltide/blob/main/PRIVACY.md')
      assert.equal(await policy.getAttribute('rel'),'noopener noreferrer')
      await snap('consent-light')
      await page.evaluate(()=>{
        document.getElementById('refresh').click()
        document.getElementById('origin').dispatchEvent(new Event('input',{bubbles:true}))
        document.getElementById('pair').requestSubmit()
        document.getElementById('capture').requestSubmit()
        document.getElementById('retryPage').click()
      })
      assert.deepEqual(await calls(),[])
      assert.deepEqual(await page.evaluate(async()=>(await chrome.storage.session.get('sent')).sent),[{type:'consent'}])
      const decline = await context.newPage()
      await decline.goto(page.url())
      const cancel=decline.getByRole('button',{name:'暂不使用'})
      await cancel.click({trial:true})
      // The click handler closes its own page. Chrome may report the target
      // closed before Playwright receives the mouse-up acknowledgement.
      const closed=decline.waitForEvent('close',{timeout:3000})
      await Promise.all([closed,cancel.click().catch(error=>{
        if (!decline.isClosed() || !error.message.includes('Target page, context or browser has been closed')) throw error
      })])
      assert.ok(decline.isClosed() && !page.isClosed())
      assert.deepEqual(await sent('accept-consent'),[])
      await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
      await page.setViewportSize({width:364,height:300})
      await reload({consent:{error:'无法读取同意记录。'}})
      assert.match(await $('body').innerText(),/无法读取同意记录/)
      assert.deepEqual(await calls(),[])
      await reload(first)
      await until(()=>page.evaluate(()=>document.body.offsetHeight<=innerHeight+1 &&
        document.querySelector('main').scrollHeight>document.querySelector('main').clientHeight &&
        document.getElementById('acceptConsent').getBoundingClientRect().bottom<=innerHeight),'低窗可滚动阅读且操作始终可见')
      await snap('consent-dark-low')
      await $('#consent').press('PageDown')
      await until(()=>page.evaluate(()=>document.querySelector('main').scrollTop>0),'键盘可滚动阅读告知')
      await policy.press('Tab')
      assert.equal(await focused(),'declineConsent')
      await page.keyboard.press('Tab')
      assert.equal(await focused(),'acceptConsent')
      await page.keyboard.press('Enter')
      await page.getByText(first['accept-consent'].error).waitFor()
      assert.deepEqual(await calls(),[])
      await setup({...first,hold:'accept-consent','accept-consent':{accepted:true}})
      await $('#acceptConsent').dblclick()
      await until(()=>page.evaluate(()=>document.getElementById('acceptConsent').disabled),'等待写入时锁定同意按钮')
      assert.deepEqual(await calls(),[])
      assert.deepEqual(await sent('accept-consent'),[{type:'accept-consent'}])
      await page.evaluate(fixture=>setFixture({fixture}),fixture)
      await $('#capture').waitFor()
      assert.equal(await focused(),'title')
      assert.equal((await sent('inspect'))[0].url,url)
      assert.ok(await $('#consent').isHidden())
    } finally {
      await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'})
      await page.setViewportSize({width:364,height:590})
    }
  })
  await t.test('英文 · 浏览器语言、配对覆盖与低窗下各状态的文字和操作范围',async()=>{
    const address = 'https://forest.example/article'
    const active = {state:'active',item:{id:'pines',url:address,title:'Pine forest',sourceName:'Nature'},inbox:true,groups:['g'],tags:['t']}
    const english = {...inspect,locale:'en',choices:{collections:[{id:'g',name:'Nature'}],tags:[{id:'t',name:'Trees'}]}}
    const load = async(fixture,url=address)=>{
      await page.evaluate(async({fixture,url})=>{
        sessionStorage.url=url
        await setFixture({fixture,sent:[]})
      },{fixture,url})
      await page.reload()
      await ready()
    }
    async function check(label) {
      assert.equal(await $('html').getAttribute('lang'),'en',label)
      await until(()=>page.evaluate(()=>document.body.offsetHeight<=innerHeight+1),label+' fits Chrome window')
      const {copy,overflow} = await page.evaluate(async()=>{
        await document.fonts.ready
        const copy=[document.body.innerText,document.title]
        for (const node of document.querySelectorAll('[title],[aria-label],[placeholder]'))
          copy.push(node.title,node.getAttribute('aria-label'),node.placeholder)
        const overflow=[]
        for (const node of document.querySelectorAll('html,body,main,header,footer,button,a,summary,dialog,#menu,#inboxLabel')) {
          if (!node.checkVisibility() || !node.getClientRects().length) continue
          const box=node.getBoundingClientRect()
          if (node.scrollWidth>node.clientWidth+1 || box.left< -1 || box.right>innerWidth+1 ||
              (node.matches('button,a,summary,header,footer,#inboxLabel') && node.scrollHeight>node.clientHeight+1) ||
              (node.matches('header,footer') && (box.top< -1 || box.bottom>innerHeight+1)))
            overflow.push(node.id || node.localName)
        }
        return {copy:copy.join(' '),overflow}
      })
      assert.doesNotMatch(copy,/\p{Script=Han}|\{\w+\}/u,label)
      assert.deepEqual(overflow,[],label)
    }
    const menu = async selector=>{
      await $('#menuToggle').click()
      await check('menu')
      await $(selector).click()
    }
    try {
      await page.emulateMedia({reducedMotion:'reduce'})
      for (const height of [590,430]) {
        await page.setViewportSize({width:364,height})
        await page.evaluate(()=>{sessionStorage.language='en-GB'})
        await load({consent:{accepted:false}})
        assert.deepEqual(await page.evaluate(()=>window.calls),[])
        const notice=await $('#consent').innerText()
        for (const term of ['full URL','title','link','source','unencrypted HTTP','127.0.0.1','duplicate','queued','token','identifiers','encrypt','HTTPS','icon'])
          assert.ok(notice.includes(term),term)
        assert.equal(await page.getByRole('link',{name:'View privacy policy'}).getAttribute('href'),'https://github.com/wuyueea/foltide/blob/main/PRIVACY.md')
        if (height===430) await page.waitForSelector('html.tight')
        await check('consent')
        await load({})
        assert.equal(await $('#connect').innerText(),'Connect to Foltide')
        await check('pair')
        await page.evaluate(()=>{sessionStorage.language='zh-TW'})
        await load({inspect:english})
        assert.equal(await $('#inboxLabel').innerText(),'Add to Inbox')
        assert.equal(await $('#save').innerText(),'Collect')
        assert.equal(await $('#title').getAttribute('placeholder'),'Leave blank to use the domain')
        await check('collect')
        await $('#collections summary').click()
        await $('#filter').fill('Inbox')
        await $('#filter').press('Enter')
        assert.match(await $('#formError').innerText(),/reserved/)
        await check('collections')
        for (const id of ['tags','notes','sources']) {
          await $('#'+id+' summary').click()
          await check(id)
        }
        await menu('#disconnect')
        await check('disconnect')
        await $('#keep').click()
        await load({inspect:{...english,lookup:active}})
        assert.equal(await $('#heading').innerText(),'Saved')
        await check('saved')
        await $('#append').click()
        await check('append')
        await load({inspect:{...english,lookup:{...active,state:'deleted'}}})
        assert.match(await $('#feedback').innerText(),/Trash/)
        await check('trash')
        const item={op:'blocked',url:address,title:'Pines',blocked:true,message:'Sync blocked.'}
        await load({inspect:{...english,pending:[item,{op:'waiting',url:'https://lake.example/'}]}})
        await check('queued')
        await $('#viewQueue').click()
        await check('queue')
        await $('#queue [data-action=discard]').first().click()
        await check('discard')
        await $('#dismiss').click()
        await load({inspect:{...english,offline:true}})
        await check('offline')
        await load({inspect:english},'chrome://newtab/')
        assert.ok(await $('#restricted').isVisible())
        await check('restricted')
      }
      for (const [tone,icon] of [['success','CircleCheck'],['warning','Clock'],['error','TriangleAlert'],[undefined,'Clock']]) {
        await load({inspect:{...english,lastLink:{tone,message:'Link result'}}})
        assert.equal(await $('#lastLink use').getAttribute('href'),'#'+icon)
      }
      // The worker completes this action in the old language. The following
      // status check discovers that the library changed its preference.
      for (const messageKey of ['wSaved','wUpdated']) {
        await load({inspect:{...english,locale:'zh-CN'}})
        await page.evaluate(fixture=>setFixture({fixture}),{
          inspect:{...english,lookup:active},
          submit:{saved:true,op:'save',locale:'zh-CN',messageKey,message:'旧语言消息',lookup:active},
        })
        await $('#save').click()
        await $('#saved').waitFor()
        await check(messageKey)
        assert.equal(await $('#feedback').textContent(),messageKey==='wSaved'?'Saved':'Organization updated. Original content kept.')
        assert.equal(await $('#feedback').evaluate(el=>el.classList.contains('sr-only')),messageKey==='wSaved')
      }
      for (const [messageKey,expected] of [
        ['wRemoved','Removed from the sync queue. Saved resources are unchanged.'],
        ['wDiscarded','Offline input discarded. The original resource is unchanged.'],
        ['wStale','This item has changed. Refresh to check it.'],
      ]) {
        const item={op:'queued',url:address,title:'Pines',blocked:true,retained:messageKey==='wDiscarded'}
        await load({inspect:{...english,locale:'zh-CN',pending:[item]}})
        await $('#viewQueue').click()
        await $('#queue [data-action=discard]').click()
        await page.evaluate(fixture=>setFixture({fixture}),{
          inspect:english,discard:{locale:'zh-CN',messageKey,message:'旧语言消息'},
        })
        await $('#confirmDiscard').click()
        await $('#emptyQueue').waitFor()
        assert.equal(await $('#feedback').textContent(),expected)
        await check(messageKey)
      }
      for (const step of ['icon','confirm-icon']) {
        const target=address+'/'+step
        await load({inspect:{...english,locale:'zh-CN'}},target)
        await $('#title').fill('Unsent draft')
        const denied={locale:'en',unauthorized:true,message:'Pair again.'}
        await page.evaluate(fixture=>setFixture({fixture}),{
          inspect:{...english,unauthorized:true},icon:{locale:'zh-CN',url:target,ticket:'sample'},[step]:denied,
        })
        await $('#getIcon').click()
        await $('#pair').waitFor()
        await check(step+' authorization expired')
        assert.equal(await $('#feedback').textContent(),'Pair again.')
        assert.ok(await $('#save').isHidden())
        assert.equal((await sent('confirm-icon')).length,step==='icon'?0:1)
        assert.equal(await page.evaluate(async url=>{
          const key='draft:'+url
          return (await chrome.storage.session.get(key))[key]?.value.title
        },target),'Unsent draft')
      }
      await load({inspect:{...english,pending:[{op:'legacy',url:address,message:'保留旧消息'}]}})
      assert.equal(await $('#promise').innerText(),'保留旧消息')
      await page.evaluate(fixture=>setFixture({fixture}),{inspect:{...english,locale:'zh-CN',unauthorized:true}})
      await $('#menuToggle').click()
      await $('#refresh').click()
      await $('#pair').waitFor()
      assert.equal(await $('html').getAttribute('lang'),'zh-CN')
      assert.equal(await $('#connect').innerText(),'连接 Foltide')
    } finally {
      await page.evaluate(()=>{delete sessionStorage.language})
      await page.setViewportSize({width:364,height:590})
      await page.emulateMedia({reducedMotion:'no-preference'})
    }
  })
  await t.test('后台保护失败时显示原因并保留本页输入',async()=>{
    const error='本地加密不可用，无法暂存。'
    const address='https://lake.example/storage'
    await open(address)
    await page.evaluate(fixture=>chrome.storage.session.set({fixture}),{inspect,submit:{error}})
    await $('#title').fill('保留本次输入')
    await $('#save').click()
    await page.waitForFunction(()=>!document.querySelector('#actions').inert)
    assert.equal(await $('#formError').innerText(),error)
    assert.equal(await $('#title').inputValue(),'保留本次输入')
    await open(address)
    assert.equal(await $('#title').inputValue(),'保留本次输入')
  })
  await t.test('R2-4 · 透明站标按主题补底，满幅方块仅撞色时描边，低清图限放，切换视图清除分析结果',async()=>{
    const samples = await page.evaluate(()=>[
      ['black',16,'#000','circle',true,false],
      ['white',128,'#fff','circle',false,true],
      ['color',128,'#00adff','circle',false,false],
      ['opaque',32,'#888','square',false,false],
      ['blue',64,'#00f','square',true,false],
      ['black-square',128,'#000','square',true,false],
      ['white-square',128,'#fff','square',false,true],
      ['rounded',128,'#fff','rounded',false,true],
      ['hollow',64,'#000','hollow',true,false],
      ['thin',16,'#606060','circle',true,false],
      ['solid',16,'#606060','square',false,false],
      ['empty',16,'transparent','square',false,false],
      ['weighted',256,'#000','split',true,false],
    ].map(([name,size,color,shape,dark,light])=>{
      const canvas=document.createElement('canvas')
      canvas.width=canvas.height=size
      const ctx=canvas.getContext('2d')
      ctx.fillStyle=color
      if (shape==='split') {
        ctx.fillRect(0,0,size/2,size)
        ctx.fillStyle='rgba(255,255,255,.1)'
        ctx.fillRect(size/2,0,size/2,size)
      } else if (shape==='circle') {
        ctx.beginPath()
        ctx.arc(size/2,size/2,size*.38,0,Math.PI*2)
        ctx.fill()
      } else if (shape==='rounded') {
        ctx.beginPath()
        ctx.roundRect(0,0,size,size,size/8)
        ctx.fill()
      } else {
        ctx.fillRect(0,0,size,size)
        if (shape==='hollow') ctx.clearRect(size/4,size/4,size/2,size/2)
      }
      const fullBleed=shape==='square' && color!=='transparent'
      return {name,size,dark,light,fullBleed,icon:canvas.toDataURL()}
    }))
    const site=$('#site')
    const cleared=async()=>assert.deepEqual(await site.evaluate(el=>[
      el.querySelector('canvas')!==null,el.dataset.contrastDark ?? null,el.dataset.contrastLight ?? null,
      el.dataset.fullBleed ?? null,el.style.getPropertyValue('--icon-w'),el.style.getPropertyValue('--icon-h'),
    ]),[false,null,null,null,'',''])
    try {
      for (const [theme,system,height] of [['light','dark',631],['dark','light',631],['system','light',430],['system','dark',430]]) {
        await page.emulateMedia({colorScheme:system,reducedMotion:'reduce'})
        await page.setViewportSize({width:height===631?1280:364,height})
        inspect.theme=theme
        const mode=theme==='system'?system:theme
        for (const {name,size,icon,dark,light,fullBleed} of samples) {
          inspect.lookup.icon=icon
          await open('https://lake.example/icon')
          await $('#site canvas').waitFor()
          const collision=mode==='dark'?dark:light
          const backed=collision && !fullBleed
          const edge=Math.min(backed?27:31,size*1.25)
          const actual=await site.evaluate((el,mode)=>{
            const style=getComputedStyle(el),canvas=el.querySelector('canvas')
            const reference=document.createElement('span')
            reference.style.backgroundColor=mode==='dark'?'color-mix(in srgb,var(--ink) 75%,var(--bg))':
              'color-mix(in srgb,var(--ink) 43%,var(--bg))'
            document.body.append(reference)
            const backing=getComputedStyle(reference).backgroundColor
            reference.remove()
            const overlay=getComputedStyle(el,'::after')
            return {backing,shadow:overlay.boxShadow,frame:[overlay.width,overlay.height],
              values:[el.dataset.contrastDark,el.dataset.contrastLight,
              el.dataset.fullBleed,style.overflow,parseFloat(style.borderRadius)>0,
              el.style.getPropertyValue('--icon-w'),el.style.getPropertyValue('--icon-h'),
              style.backgroundColor,style.padding,style.boxShadow,el.offsetWidth,el.offsetHeight,
              canvas.offsetWidth,canvas.offsetHeight,getComputedStyle(canvas).objectFit]}
          },mode)
          assert.deepEqual(actual.values,[String(dark),String(light),String(fullBleed),'hidden',true,size+'px',size+'px',
            backed?actual.backing:'rgba(0, 0, 0, 0)',backed?'2px':'0px','none',31,31,edge,edge,'contain'],
            [theme,system,name].join('/'))
          if (collision && fullBleed) {
            assert.match(actual.shadow,/inset/)
            assert.match(actual.shadow,/0px 0px 0px 1px/)
            assert.deepEqual(actual.frame,['31px','31px'])
          } else assert.equal(actual.shadow,'none')
          if (['black','white','color','black-square','white-square'].includes(name)) await snap([theme,system,name].join('-'))
        }
      }
      await $('#menuToggle').click()
      await $('#queueToggle').click()
      await cleared()
      await $('#back').click()
      await $('#site canvas').waitFor()
      delete inspect.lookup.icon
      await page.evaluate(fixture=>chrome.storage.session.set({fixture}),fixture)
      await $('#menuToggle').click()
      await $('#refresh').click()
      await until(async()=>await site.textContent()==='山','刷新无站标时恢复首字')
      await cleared()
    } finally {
      delete inspect.lookup.icon
      delete inspect.theme
      await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'})
      await page.setViewportSize({width:364,height:590})
    }
  })
  await t.test('核对已收藏回执时，另一库或替换后的同址资源不能冒充原资源',async()=>{
    const address='https://lake.example/receipt'
    await open(address)
    const original={state:'active',item:{id:'first',url:address,title:'原收藏'}}
    const submit={saved:true,op:'saved',lookup:original,message:'已收藏'}
    const read=inspect=>page.evaluate(fixture=>chrome.storage.session.set({fixture}),{inspect,submit})
    await read({error:'操作中断'})
    await $('#save').click()
    await $('#retryPage').waitFor()
    await read({...inspect,offline:true,lookup:null})
    await $('#retryPage').click()
    await page.waitForFunction(()=>!document.querySelector('#actions').inert)
    assert.match(await $('#feedback').innerText(),/未能读取收藏结果/)
    for (const [libraryId,id] of [['two','first'],['two','second'],['one','second']]) {
      const lookup={state:'active',item:{id,url:address,title:'同址替代项'}}
      await read({...inspect,libraryId,lookup})
      await $('#retryPage').click()
      await page.waitForFunction(()=>!document.querySelector('#actions').inert)
      assert.match(await $('#feedback').innerText(),/原资源库或收藏已变化/)
      assert.doesNotMatch(await $('body').innerText(),/已收藏|同址替代项/)
      assert.ok(await $('#details').isHidden() && await $('#append').isHidden())
      assert.equal(await $('#details').getAttribute('href'),null)
      assert.equal(await $('#retryPage').innerText(),'核对结果')
    }
    await read({...inspect,lookup:original})
    await $('#retryPage').click()
    await $('#details').waitFor()
    assert.equal(await $('#details').getAttribute('href'),inspect.origin+'/#view=library&item=first')
    assert.equal((await sent('submit')).length,1)
    assert.deepEqual((await sent('inspect')).slice(1).map(m=>[m.retry,m.libraryId]),Array(6).fill([false,'one']))
  })
  await t.test('链接结果按成功、等待、错误分别提示，返回当前页不重复播报',async()=>{
    for (const [message,kind] of [['链接已放入收集箱','success'],['链接已暂存，等待同步','waiting'],
      ['链接仍在回收站','error'],['保存失败，请重试','error']]) {
      inspect.lastLink={message,sourceUrl:url,tone:kind==='waiting'?'warning':kind}
      inspect.theme='light'
      await open()
      const notice=$('#lastLink')
      assert.equal(await notice.innerText(),message)
      assert.ok(await notice.locator('svg').isVisible())
      const color=await notice.evaluate(el=>getComputedStyle(el).color)
      assert.equal(color,{success:'rgb(0, 116, 107)',waiting:'rgb(148, 87, 11)',error:'rgb(184, 52, 62)'}[kind])
      inspect.theme='dark'
      await open()
      const dark=await notice.evaluate(el=>getComputedStyle(el).color)
      assert.equal(dark,{success:'rgb(128, 207, 198)',waiting:'rgb(237, 185, 97)',error:'rgb(255, 156, 156)'}[kind])
      await $('#menuToggle').click()
      await $('#queueToggle').click()
      await $('#back').click()
      assert.ok(await notice.isHidden())
    }
    delete inspect.lastLink
    delete inspect.theme
  })
  await t.test('集合保留名和超长名提示关联输入框，重输、Esc 和切换折叠区清除',async()=>{
    await open('https://lake.example/invalid-group')
    const reject = async (name,mouse=false)=>{
      await $('#filter').fill(name)
      if (mouse) await $('#create').click()
      else await $('#filter').press('Enter')
      assert.equal(await $('#formError').innerText(),'请换用 40 字以内的非系统集合名。')
      assert.equal(await focused(),'filter')
      await checkInvalid('#filter','formError')
      await checkBorder('#filter',true)
    }
    const cleared = async()=>{
      await checkInvalid('#filter')
      assert.ok(await $('#formError').isHidden())
      await checkBorder('#filter',false)
    }
    await $('#collections summary').click()
    await reject('收集箱',true)
    await reject('  ＩＮＢＯＸ  ',true)
    for (const name of ['All Resources','PINNED','Recent',' Trash ']) await reject(name)
    await reject('湖'.repeat(41),true)
    await reject('收集箱')
    await $('#filter').fill('摄影')
    await cleared()
    assert.ok(await $('#groups button[value=g]').isVisible())
    await reject('湖'.repeat(41))
    await page.keyboard.press('Escape')
    await cleared()
    assert.ok(await $('#collections summary').evaluate(el=>document.activeElement===el))
    await $('#collections summary').click()
    await reject('收集箱')
    await $('#notes summary').click()
    await cleared()
    assert.equal(await focused(),'note')
    assert.deepEqual(await sent('submit'),[])
    try {
      inspect.theme='dark'
      await page.setViewportSize({width:364,height:430})
      await open('https://lake.example/invalid-group-dark')
      await $('#collections summary').click()
      await reject('收集箱',true)
      await reject('湖'.repeat(41))
      assert.ok(await $('#formError').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
      await snap('dark-group-error')
      await page.keyboard.press('Escape')
      await cleared()
      assert.deepEqual(await sent('submit'),[])
    } finally {
      delete inspect.theme
      await page.setViewportSize({width:364,height:590})
    }
  })
  await t.test('长标签按 Esc 收起后提交，停在原标签供修改',async()=>{
    await open('https://lake.example/invalid-tag')
    await $('#tags summary').click()
    const invalid='湖'.repeat(41)
    await $('#tagInput').fill(invalid)
    await page.keyboard.press('Escape')
    assert.equal(await $('#tags[open]').count(),0)
    await $('#save').click()
    assert.equal(await focused(),'tagInput')
    assert.equal(await $('#tagInput').inputValue(),invalid)
    assert.ok(await page.getByRole('alert').filter({hasText:'最多 40'}).isVisible())
    await checkInvalid('#entry')
    await checkInvalid('#tagInput','formError')
    await checkBorder('#entry',true)
    await $('#tagInput').fill('湖')
    await checkBorder('#entry',false)
    await checkInvalid('#tagInput')
    assert.deepEqual(await sent('submit'),[])
  })
  await t.test('已交接的收藏遇回读中断只允许核对，不再提交',async()=>{
    for (const result of [{saved:true,op:'saved'},{pending:true,op:'pending'},{op:'accepted'}]) {
      const address='https://lake.example/'+result.op
      await open(address)
      const broken = {submit:result,inspect:{error:'操作中断'}}
      await page.evaluate(fixture=>chrome.storage.session.set({fixture}),broken)
      await $('#save').click()
      await until(async()=>(await sent('inspect')).length===2,'已提交，正在回读')
      await page.waitForFunction(()=>!document.querySelector('#actions').inert)
      assert.ok(await $('#save').isHidden())
      assert.equal(await $('#retryPage').innerText(),'核对结果')
      await $('#retryPage').click()
      await until(async()=>(await sent('inspect')).length===3,'第一次核对')
      const lookup={state:'active',item:{url:address,id:result.op,title:'已核对'}}
      await page.evaluate(fixture=>chrome.storage.session.set({fixture}),{inspect:{...inspect,lookup}})
      await $('#retryPage').click()
      await $('#details').waitFor()
      assert.ok(await $('#saved').evaluate(el=>!el.hidden))
      assert.equal(await $('#name').innerText(),'已核对')
      assert.deepEqual((await sent('inspect')).map(m=>m.retry),[true,false,false,false])
      assert.equal((await sent('submit')).length,1)
    }
  })
  await t.test('待处理正文仅关联同库同一条已核对的原收藏',async()=>{
    const address='https://lake.example/retained'
    const keep={url:address,op:'r',retained:true,note:'离线原文',libraryId:'one',retainedId:'first'}
    inspect.lookup={state:'active',item:{url:address,id:'first',title:'当前收藏',note:'库中正文'}}
    try {
      for (const invalid of [{libraryId:'two'},{libraryId:undefined},{retainedId:'replaced'},{retainedId:undefined}]) {
        inspect.pending=[{...keep,...invalid}]
        await open(address)
        assert.ok(await $('#details').isHidden())
        assert.equal(await $('#details').getAttribute('href'),null)
        assert.doesNotMatch(await $('body').innerText(),/库中正文/)
        assert.match(await $('#promise').innerText(),/核对原资源库/)
        assert.match(await $('#queuedText').innerText(),/离线原文/)
        assert.ok(await $('#viewQueue').isVisible())
      }
      inspect.pending=[keep]
      await open(address)
      assert.equal(await $('#memo').innerText(),'库中正文')
      assert.equal(await $('#details').getAttribute('href'),inspect.origin+'/#view=library&item=first')
      assert.ok(await $('#details').isVisible())
    } finally {
      inspect.pending=[]
      inspect.lookup={state:'none'}
      await page.evaluate(()=>chrome.storage.session.set({fixture:{},sent:[]}))
      await page.reload()
      await ready()
    }
  })
  assert.equal(await $('#origin').inputValue(),'http://127.0.0.1:12345')
  assert.equal(await $('#toSettings').getAttribute('href'),'http://127.0.0.1:12345/#view=extension-settings')
  for (const value of ['https://lake.example','http://127.0.0.1:9000/x','http://127.0.0.1:65536']) {
    await $('#origin').fill(value)
    assert.equal(await $('#toSettings').getAttribute('href'),null)
  }
  await $('#origin').fill('http://127.0.0.1:40500')
  assert.equal(await $('#toSettings').getAttribute('href'),'http://127.0.0.1:40500/#view=extension-settings')
  const resume = async()=> {
    delete fixture.hold
    await page.evaluate(fixture=>chrome.storage.session.set({fixture}),fixture)
  }
  assert.ok(await $('#connect').isDisabled())
  await page.evaluate(()=>chrome.storage.session.set({fixture:{pair:{field:'origin',message:'配对失败，请检查服务地址和本机服务。'}}}))
  await $('#code').fill('sample')
  await $('#origin').fill('')
  await $('#connect').click()
  await checkInvalid('#origin','feedback')
  assert.equal(await focused(),'origin')
  assert.deepEqual(await sent('pair'),[])
  await $('#origin').fill('http://127.0.0.1:40500')
  await checkInvalid('#origin')
  await $('#connect').click()
  await $('#feedback').filter({hasText:'请检查服务地址'}).waitFor()
  await checkInvalid('#origin','feedback')
  await checkInvalid('#code')
  assert.equal(await focused(),'origin')
  await $('#origin').fill(inspect.origin)
  await checkInvalid('#origin')
  await page.evaluate(()=>chrome.storage.session.set({fixture:{pair:{field:'code',message:'配对码无效或已过期，请重新生成。'}}}))
  await $('#code').fill('expired')
  await $('#connect').click()
  await $('#feedback').filter({hasText:'配对码无效'}).waitFor()
  await checkInvalid('#code','feedback')
  assert.equal(await focused(),'code')
  await $('#code').fill('sample')
  await checkInvalid('#code')
  assert.ok(await $('#feedback').isHidden())
  fixture.hold = 'pair'
  fixture.pair = {connected:true}
  inspect.review = true
  inspect.pending = [{op:'review',url:'https://example.test/local',note:'另一份暂存'}]
  await page.evaluate(fixture=>chrome.storage.session.set({fixture}),fixture)
  await $('#connect').click()
  await until(async()=>(await sent('pair')).length===3,'配对请求')
  assert.equal(await $('#connect').innerText(),'正在连接…')
  await resume()
  await $('#confirmSync').waitFor()
  assert.match(await $('#review').innerText(),/新配对目标/)
  assert.deepEqual((await sent('inspect')).map(m=>m.retry),[true,false])
  inspect.review = false
  inspect.pending = []
  fixture.hold = 'inspect'
  await page.evaluate(fixture=>chrome.storage.session.set({fixture,sent:[]}),fixture)
  await page.reload()
  await until(async()=>(await sent('inspect')).length,'首次识别请求')
  assert.ok(await $('#skeleton').isVisible())
  assert.ok(await $('#save').isHidden())
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
  const pulse = ()=>$('#skeleton b').first().evaluate(el=>getComputedStyle(el).animationName)
  assert.equal(await pulse(),'none')
  await page.emulateMedia({reducedMotion:'no-preference'})
  assert.equal(await pulse(),'skPulse')
  await snap('first-load')
  await page.emulateMedia({colorScheme:'light'})
  await resume()
  await ready()
  fixture.inspect = {error:'操作中断，请重新打开面板核对。'}
  await open()
  assert.ok(await $('#skeleton').isHidden())
  assert.ok(await $('#menuToggle').isVisible())
  assert.equal(await $('#save').isVisible(),false)
  fixture.inspect = inspect
  await page.evaluate(fixture=>chrome.storage.session.set({fixture}),fixture)
  await $('#menuToggle').click()
  await $('#refresh').click()
  await $('#capture').waitFor()
  assert.equal(await focused(),'title')
  assert.deepEqual((await sent('inspect')).map(m=>m.retry),[true,false])
  await open(deep)
  assert.ok(await $('#skeleton').isHidden())
  assert.equal(await $('#address').textContent(),visible)
  assert.equal(await $('#address').getAttribute('title'),deep)
  assert.equal((await sent('inspect'))[0].url,deep)
  await snap('deep-link')
  const saved = {id:'deep',title:deep.slice(8),url:deep,versions:{title:1,url:1}}
  inspect.lookup = {state:'active',item:saved,groups:[],tags:[]}
  await open(deep)
  assert.equal(await $('#name').textContent(),visible.slice(8))
  saved.versions.title++
  await open(deep)
  assert.equal(await $('#name').textContent(),saved.title)
  inspect.lookup = {state:'none'}
  await open()
  assert.equal(await focused(),'title')
  assert.equal(await $('#site').innerText(),'山')
  assert.equal(await $('#capture details[open]').count(),0)
  assert.equal(await $('#description').count(),0)
  assert.equal(await background('body'),'rgb(255, 255, 255)')
  assert.equal(await $('#title').evaluate(el=>el.offsetHeight),36)
  await snap('new')
  await t.test('430px 低窗展开长标签时保留输入、候选与提交入口',async()=>{
    await page.setViewportSize({width:364,height:430})
    try {
      await open('https://lake.example/compact')
      assert.equal(await $('header').evaluate(el=>el.offsetHeight),36)
      await $('#collections summary').click()
      await $('#filter').fill('川'.repeat(40))
      assert.ok(await $('#createLabel').evaluate(el=>el.clientHeight>30 && el.scrollWidth<=el.clientWidth+1))
      await $('#tags summary').click()
      await $('#tagInput').fill(Array.from({length:10},(_,i)=>'松'.repeat(39)+i).join('，'))
      await $('#tagInput').press('Enter')
      await $('#tags summary').click()
      await $('#tags summary').click()
      await until(()=>$('main').evaluate(main=>{
        const bounds = selector=>document.querySelector(selector).getBoundingClientRect()
        const input = bounds('#tagInput'), candidate = bounds('#suggestions button')
        return main.scrollHeight>main.clientHeight && input.top>=main.getBoundingClientRect().top &&
          candidate.top>=input.bottom && candidate.bottom<=main.getBoundingClientRect().bottom &&
          bounds('#save').bottom<=innerHeight
      }),'输入和首个标签候选在滚动区域内')
      await snap('low-tags')
    } finally {
      await page.setViewportSize({width:364,height:590})
      await open()
    }
  })
  await t.test('改名后的首字与快捷窗同源配色一致，长来源和队列网址在四行内滚动',async()=>{
    const address = 'https://例子.example/demo'
    const sourceUrl = 'https://lake.example/'+'a'.repeat(380)
    const scrollable = selector=>$(selector).evaluate(el=>el.clientHeight===72 && el.scrollHeight>el.clientHeight)
    try {
      // Same origin and names as quick-window.mjs.
      await open(address+'/other')
      await $('#title').fill('山间')
      assert.equal(await $('#site').innerText(),'山')
      assert.equal(await $('#site').getAttribute('data-color'),'3')
      await $('#title').fill('海岸')
      assert.equal(await $('#site').innerText(),'海')
      assert.equal(await $('#site').getAttribute('data-color'),'3')
      inspect.lookup = {state:'active',item:{id:'shore',url:address,title:'海岸',sourceUrl}}
      inspect.pending = [{url:sourceUrl,op:'long',blocked:true}]
      await open(address)
      assert.equal(await $('#site').innerText(),'海')
      assert.equal(await $('#site').getAttribute('data-color'),'3')
      assert.ok(await scrollable('#source'))
      await $('#waitingCount').click()
      assert.ok(await scrollable('#queue .record small'))
    } finally {
      inspect.pending = []
      inspect.lookup = {state:'none'}
      await open()
    }
  })
  const duration = selector=>$(selector).evaluate(el=>getComputedStyle(el).animationDuration)
  for (const reducedMotion of ['no-preference','reduce']) {
    await page.emulateMedia({reducedMotion})
    await $('#collections summary').click()
    const expanded = await duration('#collections>div')
    await page.keyboard.press('Escape')
    assert.equal(await $('#capture details[open]').count(),0)
    await $('#menuToggle').click()
    const menu = await duration('#menu')
    await $('#queueToggle').click()
    const queue = await duration('main')
    t.diagnostic(JSON.stringify({reducedMotion,expanded,menu,queue}))
    assert.deepEqual([expanded,menu,queue],reducedMotion==='reduce'?['0s','0s','0s']:['0.17s','0.18s','0.18s'])
    await $('#back').click()
    assert.equal(await duration('main'),'0s')
  }
  await page.emulateMedia({reducedMotion:'no-preference'})
  await $('#menuToggle').click()
  assert.equal(await focused(),'refresh')
  assert.match(await $('#queueToggle').innerText(),/待同步\s*0$/)
  assert.ok(await $('#cancel').isVisible() && await $('#cancel').isDisabled())
  await page.keyboard.press('ArrowUp')
  assert.equal(await focused(),'disconnect')
  await page.keyboard.press('ArrowUp')
  assert.equal(await focused(),'queueToggle')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.equal(await focused(),'refresh')
  await page.keyboard.press('Escape')
  assert.equal(await focused(),'menuToggle')
  await $('#menuToggle').click()
  await $('#queueToggle').press('Enter')
  assert.equal(await focused(),'back')
  assert.equal(await $('#queueCount').textContent(),'（0 项）')
  assert.equal(await $('header strong').textContent(),'待同步（0 项）')
  assert.ok(await $('#emptyQueue').isVisible())
  assert.ok(await $('#retry').isHidden())
  assert.ok(await $('#actions').isHidden())
  assert.equal(await duration('main'),'0.18s')
  await snap('empty-queue')
  await $('#back').click()
  await $('#menuToggle').click()
  await $('#disconnect').click()
  assert.equal(await $('#effect').textContent(),'')
  await $('#keep').click()
  assert.equal(await focused(),'menuToggle')
  await $('#title').fill('山间的松林')
  await $('#menuToggle').click()
  assert.ok(await $('#cancel').isDisabled())
  await page.keyboard.press('Escape')
  await $('#title').fill('薄雾')
  assert.equal(await $('#site').innerText(),'薄')
  await $('#tags summary').click()
  assert.equal(await focused(),'tagInput')
  await $('#tagInput').fill('中文')
  await $('#tagInput').dispatchEvent('keydown',{key:'Enter',isComposing:true})
  assert.equal(await $('#tagInput').inputValue(),'中文')
  assert.deepEqual(await sent('submit'),[])
  await $('#tagInput').fill('')
  const nativePaste = await $('#tagInput').evaluate(input=>{
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain','＃海')
    return input.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
  })
  assert.ok(nativePaste)
  await page.keyboard.insertText('＃海')
  assert.equal(await $('#tagInput').inputValue(),'＃海')
  assert.deepEqual(await $('#suggestions button').allTextContents(),['# 海边','添加「海」'])
  await $('#tagInput').fill('海边')
  await $('#notes summary').click()
  assert.equal(await $('#tagCount').innerText(),'#海边')
  await $('#tags summary').click()
  const long = '暖'.repeat(40)
  await $('#tagInput').evaluate((input,long)=>{
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain',long+'暖，山间')
    input.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
  },long)
  assert.ok(await page.getByRole('alert').filter({hasText:'最多 40'}).isVisible())
  assert.equal(await $('#tagInput').inputValue(),long+'暖，山间')
  await $('#tagInput').fill('')
  await $('#tagInput').evaluate((input,long)=>{
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain','＃海边，#灵感；工具，#海边\nC#\t'+long)
    input.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
  },long)
  await page.setViewportSize({width:324,height:350})
  assert.equal(await $('#tags button[aria-label^=移除]').count(),5)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
    document.querySelector('#save').getBoundingClientRect().bottom<=innerHeight &&
    [...document.querySelectorAll('#tags button')].every(el=>el.scrollWidth<=el.clientWidth+1)))
  await $('#tagInput').scrollIntoViewIfNeeded()
  await snap('narrow')
  await $('#collections summary').click()
  assert.equal(await $('#capture details[open]').count(),1)
  assert.equal(await focused(),'filter')
  const group = $('#groups button[value=g]')
  await group.click()
  assert.equal(await group.getAttribute('aria-pressed'),'true')
  assert.equal(await focused(),'filter')
  await $('#filter').press('Enter')
  assert.equal(await group.getAttribute('aria-pressed'),'false')
  await $('#filter').fill('摄影')
  await $('#filter').press('Enter')
  assert.equal(await group.getAttribute('aria-pressed'),'true')
  await $('#notes summary').click()
  assert.ok(await $('#note').evaluate(el=>el.rows===3 && el.offsetHeight>60))
  await $('#note').fill('山间的湖泊\n'.repeat(12)+'末行')
  await $('#note').press('Control+Home')
  await $('#notes summary').click()
  await $('#notes summary').click()
  assert.equal(await focused(),'note')
  assert.ok(await $('#note').evaluate(el=>el.selectionStart===el.value.length &&
    el.selectionEnd===el.value.length && el.scrollTop>0 && el.scrollHeight-el.scrollTop-el.clientHeight<=1))
  await snap('note-reopened')
  await $('#note').fill('保留\n备注')
  await $('#sources summary').click()
  await $('#sourceName').fill('山川')
  await $('#sourceUrl').fill('invalid')
  await $('#notes summary').click()
  await $('#save').click()
  assert.equal(await focused(),'sourceUrl')
  await checkInvalid('#sourceUrl','formError')
  await checkBorder('#sourceUrl',true)
  await snap('source-error')
  assert.equal(await $('#capture details[open]').count(),1)
  assert.ok(await page.getByRole('alert').filter({hasText:'有效的来源网址'}).evaluate(el=>{
    const bounds = el.getBoundingClientRect()
    return bounds.top>=document.querySelector('header').getBoundingClientRect().bottom &&
      bounds.bottom<=document.querySelector('#actions').getBoundingClientRect().top &&
      document.elementFromPoint(bounds.x+20,bounds.y+8)?.closest('p')===el
  }),'来源错误应在低窗的可见区域')
  assert.deepEqual(await sent('submit'),[])
  await $('#notes summary').click()
  await checkInvalid('#sourceUrl')
  assert.ok(await $('#formError').isHidden())
  await $('#save').click()
  await checkInvalid('#sourceUrl','formError')
  await $('#sourceUrl').fill('https://source.example/article')
  await checkInvalid('#sourceUrl')
  await $('#inbox').check()
  await $('#menuToggle').click()
  await $('#cancel').click()
  assert.equal(await $('#confirmDiscard').innerText(),'放弃草稿')
  assert.ok(await $('#keep').isHidden())
  await page.keyboard.press('Escape')
  assert.equal(await focused(),'menuToggle')
  assert.equal(await $('#note').inputValue(),'保留\n备注')
  await open(url.replace('#one','#two'))
  assert.equal(await $('#note').inputValue(),'')
  await open()
  assert.equal(await $('#note').inputValue(),'保留\n备注')
  assert.match(await $('body').innerText(),/已恢复本页草稿/)
  await $('#save').click()
  await page.getByRole('alert').filter({hasText:'服务暂时不可用'}).waitFor()
  assert.equal(await $('#save').innerText(),'重试')
  const [request] = await sent('submit')
  assert.deepEqual(request.input.newTags,['灵感','工具','C#',long])
  assert.deepEqual(request.input.tagIds,['t'])
  assert.deepEqual(request.input.collectionIds,['g'])
  assert.equal(request.input.inbox,true)
  assert.equal(request.input.sourceName,'山川')
  assert.equal(request.input.sourceUrl,'https://source.example/article')
  assert.equal(request.input.url,url)
  assert.equal(request.libraryId,'one')
  assert.equal(await $('#title').inputValue(),'薄雾')

  await page.setViewportSize({width:364,height:590})
  // An unsent draft may outlive the address becoming occupied. A tag edit
  // must not silently promote it to a body-less append.
  const other = url+'-draft'
  const note = '    alpha\n'
  await open(other)
  await $('#notes summary').click()
  await $('#note').fill(note)
  await $('#sources summary').click()
  await $('#sourceName').fill('  发现地 ')
  inspect.lookup = {state:'active',item:{id:'occupied',url:other,title:'另一端',note:'alpha'},groups:[],tags:[]}
  await open(other)
  await $('#tags summary').click()
  await $('#suggestions button[value=t]').click()
  await open(other)
  assert.equal(await $('#note').inputValue(),note)
  assert.equal(await $('#sourceName').inputValue(),'  发现地 ')
  await $('#save').click()
  await page.getByRole('alert').filter({hasText:'服务暂时不可用'}).waitFor()
  const [{input}] = await sent('submit')
  assert.equal(input.expectedId,undefined)
  assert.equal(input.note,note)
  assert.equal(input.sourceName,'  发现地 ')
  assert.deepEqual(input.tagIds,['t'])
  inspect.lookup = {state:'none'}
  await open()
  const draftKey = 'draft:'+url
  const getDraft = ()=>page.evaluate(async key=>(await chrome.storage.session.get(key))[key],draftKey)
  const draft = await getDraft()
  assert.ok(draft.until>Date.now()+14*60000 && draft.until<=Date.now()+15*60000)
  inspect.libraryId = 'different'
  await open()
  assert.equal(await $('#capture').isVisible(),false)
  assert.ok(await $('#actions').isHidden() && await $('#close').isVisible())
  assert.match(await $('#queuedText').innerText(),/保留/)
  inspect.libraryId = 'one'
  choices.tags = [{name:'山林',id:'t'},{name:'海边',id:'new'}]
  choices.collections = [{name:'画册',id:'g'},{name:'摄影',id:'another'}]
  inspect.theme = 'dark'
  await open()
  assert.match(await $('#groupCount').innerText(),/画册/)
  assert.match(await $('#tagCount').innerText(),/山林/)
  assert.equal(await $('#groups button[value=another]').getAttribute('aria-pressed'),'false')
  assert.equal(await group.getAttribute('aria-pressed'),'true')
  choices.tags.shift()
  await open()
  assert.equal(await $('#save').isDisabled(),true)
  await $('#tags summary').click()
  assert.match(await $('#entry').innerText(),/已失效/)
  await page.evaluate(key=>chrome.storage.session.set({[key]:{until:Date.now()-1,value:{title:'过期'}}}),draftKey)
  await open()
  assert.equal(await getDraft(),undefined)
  assert.equal(await $('#title').inputValue(),'山间的松林')
  await snap('dark')
  const elevated = 'rgb(25, 31, 33)'
  assert.equal(await background('body'),elevated)
  for (const selector of ['#title','#note','#entry']) assert.equal(await background(selector),'rgb(16, 21, 22)')
  await $('#menuToggle').click()
  assert.equal(await background('#menu'),elevated)
  await $('#disconnect').click()
  assert.equal(await background('dialog'),elevated)
  assert.equal(await background('.danger'),'rgb(184, 52, 62)')
  await snap('dark-dialog')
  await $('#dismiss').click()
  const item = {id:'original',url,title:'原收藏',note:'原备注',description:'历史描述',sourceName:'来处'}
  inspect.lookup = {state:'active',item,tags:['new'],groups:['g'],inbox:true}
  await open()
  assert.equal(await $('#details').getAttribute('href'),inspect.origin+'/#view=library&item=original')
  assert.deepEqual(await $('#pills>span').allTextContents(),['收集箱','画册','#海边'])
  assert.match(await $('#source').innerText(),/发现来源\s*来处/)
  assert.doesNotMatch(await $('body').innerText(),/历史描述/)
  assert.equal(await $('#memo').innerText(),'原备注')
  await $('#append').click()
  assert.ok(await $('#menuToggle').isVisible())
  assert.ok(await group.isDisabled())
  assert.equal(await $('#capture details[open]').count(),0)
  assert.ok(await $('#inbox').isDisabled())
  assert.ok(await $('#save').isDisabled())
  await $('#tags summary').click()
  assert.equal(await $('#entry button:disabled').innerText(),'#海边')
  assert.match(await $('#entry button:disabled').getAttribute('aria-label'),/已关联/)
  await $('#tagInput').fill('夏日')
  await $('#tagInput').press('Enter')
  await snap('append')
  await $('#save').click()
  await page.getByRole('alert').filter({hasText:'服务暂时不可用'}).waitFor()
  const [append] = await sent('submit')
  assert.deepEqual(append.input,{url,expectedId:'original',collectionIds:[],tagIds:[],newTags:['夏日'],newCollections:[]})
  item.id = 'replacement'
  await open()
  assert.ok(await $('#capture').isHidden())
  assert.ok(await $('#actions').isHidden() && await $('#close').isVisible())
  assert.match(await $('#feedback').innerText(),/已变化/)
  await $('#menuToggle').click()
  await $('#cancel').click()
  assert.equal(await focused(),'dismiss')
  await page.evaluate(()=>{
    chrome.storage.session.remove = async()=>{throw Error('模拟草稿删除失败')}
  })
  await $('#confirmDiscard').click()
  await $('#feedback').filter({hasText:'操作中断'}).waitFor()
  assert.ok(await getDraft())
  assert.match(await $('#queuedText').innerText(),/夏日/)

  // A fresh, single-navigation tab can be closed by the popup itself.
  const closing = await context.newPage()
  await closing.addInitScript(url=>{
    chrome.tabs.query = async()=>[{title:'山间的松林',url}]
  },url)
  await closing.goto(page.url())
  await closing.locator('#menuToggle').click()
  await closing.locator('#cancel').click()
  await Promise.all([
    closing.waitForEvent('close',{timeout:3000}),
    closing.locator('#confirmDiscard').click(),
  ])
  assert.equal(await getDraft(),undefined)
  assert.deepEqual(await sent('submit'),[])
  assert.deepEqual(await sent('discard'),[])
  await open()
  assert.equal(await $('#memo').innerText(),'原备注')
  assert.equal(await $('#name').innerText(),'原收藏')
  assert.equal(await $('#details').getAttribute('href'),inspect.origin+'/#view=library&item=replacement')
  assert.deepEqual(await $('#pills>span').allTextContents(),['收集箱','画册','#海边'])
  inspect.lookup = {state:'deleted',item}
  await open()
  assert.ok(await $('#save').isHidden())
  assert.equal(await $('#feedback').innerText(),'该资源已在回收站。')
  await snap('bin')
  assert.equal(await $('#name').innerText(),item.title)
  assert.equal(await $('#toBin').getAttribute('href'),inspect.origin+'/#view=bin')
  assert.ok(await $('#toBin').isVisible())
  inspect.lookup = {state:'blocked'}
  await open()
  assert.ok(await $('#actions').isHidden() && await $('#close').isVisible())
  assert.match(await $('#feedback').innerText(),/无法核对原收藏/)
  inspect.lookup = {state:'none'}
  await open('chrome://settings/')
  assert.ok(await $('#restricted').isVisible())
  assert.ok(await $('#actions').isHidden())
  assert.equal(await duration('main'),'0.18s')
  await snap('restricted')
  assert.ok(await $('#capture').isHidden())
  assert.ok(await $('#save').isHidden())
  assert.equal((await sent('inspect'))[0].url,undefined)
  inspect.pending = [{op:'restricted',url,title:'待同步的普通网页'}]
  await open('chrome://settings/')
  assert.ok(await $('#restricted').isVisible() && await $('#actions').isHidden())
  assert.equal(await $('#waitingCount').innerText(),'1 项待同步')
  await $('#waitingCount').click()
  assert.equal(await $('#queue .record strong').innerText(),'待同步的普通网页')
  await $('#back').click()
  assert.ok(await $('#restricted').isVisible() && await $('#actions').isHidden())
  inspect.pending = []
  inspect.theme = 'light'
  const dataUrl = await page.evaluate(()=>{
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 16
    canvas.getContext('2d').fillRect(0,0,10,10)
    return canvas.toDataURL()
  })
  fixture.icon = {url,dataUrl,ticket:'sample'}
  fixture['confirm-icon'] = {url,dataUrl}
  await open()
  assert.deepEqual(await sent('icon'),[])
  await $('#getIcon').click()
  await $('#site canvas').waitFor()
  assert.equal(await $('#iconLabel').innerText(),'已更新')
  await $('#iconLabel').filter({hasText:'更新图标'}).waitFor()
  assert.deepEqual((await sent('confirm-icon'))[0],{type:'confirm-icon',url,libraryId:'one',ticket:'sample'})
  await $('#title').fill('改名')
  assert.equal(await $('#site canvas').count(),1)
  inspect.lookup.icon = dataUrl
  await t.test('HTTP 网页仍能展示缓存并收藏，仅禁用手动取标',async()=>{
    const address='http://lake.example/article'
    await open(address)
    await $('#site canvas').waitFor()
    assert.ok(await $('#getIcon').isDisabled())
    assert.match(await $('#identity').innerText(),/仅.*HTTPS/)
    await snap('http-cached')
    await $('#getIcon').evaluate(el=>el.click())
    await $('#save').click()
    await page.getByRole('alert').filter({hasText:'服务暂时不可用'}).waitFor()
    assert.deepEqual(await sent('icon'),[])
    assert.deepEqual(await sent('confirm-icon'),[])
    assert.equal((await sent('submit'))[0].input.url,address)
  })
  fixture.icon = {url:url+'2',dataUrl,ticket:'sample'}
  await open()
  await $('#site canvas').waitFor()
  await $('#getIcon').click()
  await $('#iconError').waitFor()
  assert.deepEqual(await sent('confirm-icon'),[])
  assert.equal(await $('#site canvas').count(),1)
  const retained = {op:'first',url,title:'保留的原文',note,sourceName:'  来源 ',sourceUrl:'https://source.example/2',retained:true}
  inspect.pending = [retained]
  await open()
  await $('#viewQueue').click()
  assert.equal(await $('#queueCount').textContent(),'（1 项）')
  assert.ok(await $('#actions').isHidden())
  assert.equal(await $('#queue .record strong').innerText(),retained.title)
  assert.equal(await $('#queue .record p').textContent(),note)
  assert.match(await $('#queue .record').innerText(),/发现来源/)
  assert.ok(await $('#queue textarea').isHidden())
  await $('[data-action=copy]').click()
  await $('.tools small').filter({hasText:'复制失败'}).waitFor()
  assert.equal(await $('#queue textarea').evaluate(el=>el.selectionEnd-el.selectionStart===el.value.length),true)
  await page.evaluate(()=>{ sessionStorage.allowed = 'true' })
  await $('[data-action=copy]').click()
  const original = ['保留的原文',url,note,'  来源 ',retained.sourceUrl].join('\n')
  assert.equal(await page.evaluate(()=>sessionStorage.copied),original)
  assert.equal(await $('#queue textarea').inputValue(),original)
  await $('[data-action=discard]').click()
  await $('#keep').click()
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.action),'discard')
  assert.deepEqual(await sent('discard'),[])
  await open()
  await $('#viewQueue').click()
  await snap('retained')
  await $('[data-action=discard]').click()
  await $('#confirmDiscard').click()
  await until(async()=>(await sent('discard')).length,'放弃离线输入')
  assert.deepEqual(await sent('discard'),[{type:'discard',op:'first'}])
  assert.ok(await getDraft())
  inspect.review = true
  inspect.pending = [{op:'second',url,sourceUrl:'https://source.example/2',note:'确认后再投递'}]
  await open()
  assert.deepEqual((await sent('inspect')).map(m=>m.retry),[true])
  assert.equal(await $('.primary:visible').innerText(),'核对配对')
  assert.equal(await $('#reviewPair use[href="#Clock"]').count(),1)
  assert.ok(await $('#promise use[href="#Clock"]').count())
  await snap('review')
  await $('.primary:visible').click()
  assert.deepEqual((await sent('inspect')).map(m=>m.retry),[true])
  await $('#back').click()
  await $('#viewQueue').click()
  assert.match(await $('#review').innerText(),/127\.0\.0\.1.*\n.*one/)
  await $('#confirmSync').click()
  await until(async()=>(await sent('inspect')).some(m=>m.retry==='manual'),'明确确认同步')
  assert.equal((await sent('inspect')).at(-1).libraryId,'one')
  inspect.review = false
  inspect.pending = [{op:'blocked',url,blocked:true,invalid:true,message:'旧记录格式无效，已停止同步。'},
    {op:'intact',url:url+'-intact',title:'保留的正常项',note:'可取回',blocked:true}]
  await open()
  await $('#viewQueue').press('Enter')
  assert.equal(await focused(),'back')
  assert.ok(await $('#actions').isHidden())
  assert.equal(await $('#queue li').count(),2)
  assert.equal(await $('#queue li').first().locator('[data-action=copy]').count(),0)
  const intact=$('#queue li').filter({hasText:'保留的正常项'})
  await intact.locator('[data-action=copy]').click()
  await intact.getByText('已复制',{exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>sessionStorage.copied),'保留的正常项\n'+url+'-intact\n可取回')
  assert.ok(await intact.locator('[data-action=discard]').isVisible())
  await t.test('8A · 多项受阻可逐项查看、复制和移出，计数跟随操作更新',async()=>{
    const a={op:'bin',url:url+'-a',blocked:true,title:'山间',note:'甲的备注',message:'该资源已在回收站，未自动恢复。请到资源库处理。'}
    const b={op:'group',url:url+'-b',blocked:true,title:'湖畔',note:'乙的备注',collectionNames:['原集合'],message:'集合「原集合」已失效，原输入已保留。'}
    const message='已同步 1 项，2 项同步受阻'
    fixture.inspect={...inspect,pending:[a,b],message,lookup:{state:'none'}}
    fixture.discard={message:'已移出待同步，不会撤销已写入的收藏。'}
    try {
      await open('https://lake.example/third')
      assert.equal(await $('#feedback').innerText(),message)
      assert.equal(await $('#waitingLabel').innerText(),'2 项待同步')
      await $('#waitingCount').click()
      assert.equal(await $('#queueCount').textContent(),'（2 项）')
      assert.ok(await $('#actions').isHidden())
      assert.equal(await $('#queue [data-action=copy]').count(),2)
      assert.equal(await $('#feedback').innerText(),message)
      assert.ok(await $('#feedback.warning').isVisible())
      for (const entry of [a,b]) {
        const row=$('#queue li').filter({hasText:entry.title})
        assert.equal(await row.locator('.record p').innerText(),entry.note)
        await row.locator('[data-action=copy]').click()
        await row.getByText('已复制',{exact:true}).waitFor()
        assert.equal(await page.evaluate(()=>sessionStorage.copied),
          [entry.title,entry.url,entry.note,...entry.collectionNames ?? []].join('\n'))
        assert.ok(await row.getByText(entry.message,{exact:true}).isVisible())
      }
      const discard=entry=>$('#queue li').filter({hasText:entry.title}).getByRole('button',{name:'移出待同步'})
      await discard(b).click()
      await $('#keep').click()
      assert.deepEqual(await sent('discard'),[])
      assert.equal(await $('#queue li').count(),2)
      for (const entry of [b,a]) {
        await discard(entry).click()
        fixture.inspect.pending=fixture.inspect.pending.filter(item=>item!==entry)
        fixture.inspect.message=''
        await page.evaluate(fixture=>chrome.storage.session.set({fixture}),fixture)
        await $('#confirmDiscard').click()
        const count=fixture.inspect.pending.length
        await until(async()=>await $('#queue li').count()===count,'按操作号移出一项')
        assert.equal(await $('#queueCount').textContent(),'（'+count+' 项）')
        assert.equal(await $('#queueLabel').textContent(),String(count))
        assert.ok(await discard(entry).isHidden())
      }
      assert.deepEqual((await sent('discard')).map(m=>m.op),[b.op,a.op])
      assert.deepEqual((await sent('inspect')).map(m=>m.retry),[true,false,false])
      assert.ok(await $('#emptyQueue').isVisible())
    } finally {
      fixture.inspect=inspect
      delete fixture.discard
    }
  })
  inspect.pending = [{op:'third',link:true,url:'https://other.example/',sourceUrl:url,messageKey:'wWaiting',message:'已暂存，等待同步'}]
  inspect.offline = true
  await open()
  assert.match(await $('#waitingCount').innerText(),/1 项待同步/)
  await $('#waitingCount').click()
  assert.ok(await $('#retry').isVisible())
  await snap('retry')
  assert.equal(await $('#queue .record strong').innerText(),'other.example')
  assert.equal(await $('#queue .tools small').innerText(),'等待同步')
  assert.match(await $('#queue .record').innerText(),/发现来源/)
  assert.equal(await $('#queue [data-action=copy]').count(),0)
  await $('#back').click()
  assert.equal(await $('#save').innerText(),'暂存')
  assert.equal(await $('#title').inputValue(),'改名')
  delete inspect.pending[0].messageKey
  await open()
  await $('#waitingCount').click()
  assert.equal(await $('#queue .tools small').innerText(),'已暂存，等待同步')
  await open('https://lake.example/keyboard')
  await $('#notes summary').click()
  await $('#note').fill('第一行')
  await $('#note').press('End')
  await $('#note').press('Enter')
  assert.equal(await $('#note').inputValue(),'第一行\n')
  await $('#note').dispatchEvent('keydown',{key:'Enter',ctrlKey:true,isComposing:true})
  await $('#note').dispatchEvent('keydown',{key:'Enter',metaKey:true,repeat:true})
  assert.deepEqual(await sent('submit'),[])
  await $('#note').press('Control+Enter')
  await page.getByRole('alert').filter({hasText:'服务暂时不可用'}).waitFor()
  assert.equal((await sent('submit'))[0].input.note,'第一行\n')
  await $('#tags summary').click()
  await $('#tagInput').press('ArrowDown')
  await $('#tagInput').press('Enter')
  assert.match(await $('#entry').innerText(),/海边/)
  await $('#tagInput').press('Backspace')
  assert.equal(await $('#entry button').count(),0)
  await $('#tagInput').fill('新标签')
  await $('#tagInput').press('Semicolon')
  assert.match(await $('#entry').innerText(),/新标签/)
  await $('#notes summary').click()
  await $('#note').evaluate(el=>{
    for (let i=0;i<2;i++) el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',metaKey:true,bubbles:true}))
  })
  await page.waitForFunction(()=>!document.querySelector('#actions').inert)
  assert.equal((await sent('submit')).length,2)
  assert.deepEqual((await sent('submit'))[1].input.newTags,['新标签'])

  // An ordinary tab cannot expose a popup sized against its tiny first
  // viewport. Trigger the toolbar action twice and grow it to Chrome's cap.
  inspect.pending = []
  inspect.offline = false
  await page.evaluate(fixture=>chrome.storage.session.set({fixture}),{
    ...fixture,consent:{accepted:false},'accept-consent':{accepted:true},
  })
  await page.route('https://toolbar.example/**',route=>route.fulfill({
    contentType:'text/html',body:'<meta charset="utf-8"><title>高山湖泊</title>',
  }))
  await page.goto('https://toolbar.example/article')
  const action = popupTools({context,page,cdp,id,async popup(){
    const {targetInfos} = await cdp.send('Target.getTargets',{filter:[{type:'tab'}]})
    const target = targetInfos.find(item=>item.url===page.url() && item.type==='tab')
    await cdp.send('Extensions.triggerAction',{id,targetId:target.targetId})
  }})
  async function fit() {
    await until(()=>action.evaluate(`innerWidth===364 && scrollY===0 &&
      document.querySelector('#save').getBoundingClientRect().bottom<=innerHeight &&
      document.querySelector('header').getBoundingClientRect().top>=0 &&
      document.querySelector('header').getBoundingClientRect().top<=1`),'弹窗按内容打开，头尾均可见')
    t.diagnostic(await action.evaluate(`JSON.stringify({
      width:innerWidth,height:innerHeight,top:document.querySelector('header').getBoundingClientRect().top,
      header:document.querySelector('header').offsetHeight,scroll:document.querySelector('main').scrollHeight
    })`))
  }
  for (let i=0;i<2;i++) {
    await action.open()
    if (!i) {
      await until(()=>action.evaluate(`innerWidth===364 && scrollY===0 &&
        document.querySelector('#consent').checkVisibility() &&
        document.querySelector('#acceptConsent').getBoundingClientRect().bottom<=innerHeight`),'真实工具栏首次告知完整显示')
      await action.evaluate('document.getElementById("acceptConsent").click()')
      await until(()=>action.evaluate('document.activeElement.id==="title"'),'真实工具栏同意后进入收藏')
      await action.evaluate(`chrome.storage.session.set({fixture:${JSON.stringify(fixture)}})`)
    }
    await fit()
    assert.equal(await action.evaluate('document.activeElement.id'),'title')
    if (i===1) {
      await action.evaluate(`document.querySelector('#tags summary').click()
        const input=document.querySelector('#tagInput')
        input.value=Array.from({length:16},(_,i)=>'页'.repeat(37)+i).join('，')
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`)
      await until(()=>action.evaluate(`innerHeight>460 && innerHeight<=570 &&
        document.documentElement.classList.contains('compact')`),'长标签使工具栏达到紧凑限高')
      await fit()
      assert.equal(await action.evaluate('document.querySelector("header").offsetHeight'),39)
      assert.ok(await action.evaluate('document.querySelector("main").scrollHeight>document.querySelector("main").clientHeight'))
      await action.evaluate('document.querySelector("#sources summary").click()')
      await until(()=>action.evaluate('innerHeight<=460 && document.body.offsetHeight<=innerHeight+1'),'来源区回缩到 460px 内且未溢出')
      await fit()
      assert.equal(await action.evaluate('document.querySelector("header").offsetHeight'),39,'回缩不应触发极低窗顶栏')
      assert.ok(await action.evaluate(`document.scrollingElement.scrollHeight<=innerHeight+1 &&
        document.querySelector("#sourceUrl").getBoundingClientRect().bottom<=document.querySelector("footer").getBoundingClientRect().top`))
    }
    await action.dismiss()
  }
  assert.deepEqual(errors,[])
})
