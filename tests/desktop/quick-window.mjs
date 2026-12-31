import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync,spawn} from 'node:child_process'
import {access,copyFile,mkdir,mkdtemp,rm,writeFile,readFile,readdir} from 'node:fs/promises'
import {setTimeout as delay} from 'node:timers/promises'
import {tmpdir} from 'node:os'
import {basename,dirname,join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {crc32,deflateSync} from 'node:zlib'
import {dev,env,startHost} from '../../tools/host.mjs'
import {seedLegacyCollections} from '../support/legacy-collections.mjs'
import {findLibraryIcons,icons} from '../../packages/ui/collectionIcons.ts'

const desktopRoot='apps/desktop-app'
const quick=join(desktopRoot,'quick-ui')
test('W1 · 提交后立即冻结输入，迟到快照不能放开写入或复活已清空的网址',async t=>{
  const sent=[]
  globalThis.window={chrome:{webview:{postMessage:message=>sent.push(message)}}}
  t.after(()=>{delete globalThis.window})
  const {apply,edit,read,send,subscribe}=await import('../../apps/desktop-app/quick-ui/bridge.ts')
  subscribe(()=>{})
  const first={seq:0,url:'https://draft.example/one',title:'',draft:true,visible:true,writing:false}
  apply(first)
  edit('title','已录入')
  send({type:'submit'})
  apply({...first,seq:1,title:'已录入'}) // acknowledgment of the edit, before submit reached C#
  edit('url','https://draft.example/two')
  send({type:'submit'})
  assert.deepEqual(sent.map(m=>m.type),['edit','submit'])
  assert.equal(read().writing,true)
  apply({...first,seq:sent[1].seq,writing:true})
  edit('url','https://draft.example/three')
  apply({...first,seq:sent[1].seq,url:'',draft:false})
  assert.equal(read().url,'')
  assert.equal(read().draft,false)
  edit('title','下一条')
  assert.equal(read().title,'下一条')
  assert.equal(read().url,'')
})

async function sources(directory,pattern) {
  const files=(await readdir(directory)).filter(name=>pattern.test(name))
  return (await Promise.all(files.map(file=>readFile(join(directory,file),'utf8')))).join('\n')
}

test('W1 · C1 直接复用 72 个集合图标与浅深 12 色板，移除旧自绘表',async()=>{
  const ui=await sources(quick,/\.(tsx?|css)$/)
  const catalog=findLibraryIcons('','全部',[])
  assert.equal(catalog.length,72)
  assert.equal(new Set(catalog.map(({id})=>icons[id]).filter(Boolean)).size,72)
  assert.match(ui,/import\s*\{[^}]*\bicons\b[^}]*\}\s*from\s*['"][^'"]*packages\/ui\/collectionIcons(?:\.ts)?['"]/)
  assert.match(ui,/import\s*['"][^'"]*packages\/ui\/collections\.css['"]/)
  const css=await readFile('packages/ui/collections.css','utf8')
  for(const dark of [false,true]) {
    const names=new Set(css.split('\n').filter(line=>line.includes('data-mode')===dark)
      .map(line=>line.match(/data-color=["']?(\w+)["']?\]\s*\{\s*--collection-ink:/)?.[1]).filter(Boolean))
    assert.equal(names.size,12)
  }
  assert.doesNotMatch(ui,/\blibraryGroups\s*[:=]|--collection-ink\s*:/)
  for(const file of ['QuickControls.cs','QuickLayout.cs'])
    await assert.rejects(access(join(desktopRoot,file)),{code:'ENOENT'},file)
})

test('W1 · CSP、虚拟主机和受限桥不允许快捷窗直连宿主',async()=>{
  const html=await readFile(join(quick,'index.html'),'utf8')
  const policy=html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)?.[1]
  assert.ok(policy)
  assert.deepEqual(policy.split(';').map(rule=>rule.trim()).filter(Boolean).sort(),[
    "default-src 'self'","img-src 'self' data:","style-src 'self' 'unsafe-inline'","script-src 'self'",
    "font-src 'self'","connect-src 'none'","object-src 'none'","base-uri 'none'","form-action 'none'",
  ].sort())
  const ui=await sources(quick,/\.tsx?$/)
  assert.match(ui,/\.postMessage\(/)
  assert.doesNotMatch(ui,/\bfetch\s*\(|XMLHttpRequest|WebSocket|127\.0\.0\.1|\/api\/|\bsecret\b|\bAuthorization\b/i)
  const shell=await sources(desktopRoot,/^Quick.*\.cs$/)
  assert.match(shell,/SetVirtualHostNameToFolderMapping\([\s\S]*?CoreWebView2HostResourceAccessKind\.Deny\s*\)/,'虚拟主机拒绝跨源访问')
  assert.match(shell,/AddWebResourceRequestedFilter\(\s*"\*",\s*CoreWebView2WebResourceContext\.All/,'过滤全部资源')
  for(const handler of ['NavigationStarting','WebResourceRequested','NewWindowRequested','WebMessageReceived'])
    assert.match(shell,new RegExp(handler+'\\s*\\+='),handler)
  for(const property of ['AreDevToolsEnabled','AreDefaultContextMenusEnabled','IsZoomControlEnabled',
    'IsStatusBarEnabled','AreBrowserAcceleratorKeysEnabled','IsGeneralAutofillEnabled','IsPasswordAutosaveEnabled',
    'IsSwipeNavigationEnabled','IsPinchZoomEnabled'])
    assert.match(shell,new RegExp(property+'\\s*=\\s*false'),property)
  assert.match(shell,/PostWebMessageAsJson\(/)
  assert.doesNotMatch(shell,/\bsecret\b|DefaultRequestHeaders|\.BaseAddress\b|\bHttpClient\b|AddHostObjectToScript/i)
})

function defaultBuild() {
  return {build:resolve(process.env.FOLTIDE_QUICK_BUILD || 'apps/desktop-app/bin/Debug/net10.0-windows'),clientEnv:env}
}

async function connectLibrary(send) {
  const launch=new URL((await send('launch',{view:'library'})).url)
  const headers={Origin:launch.origin,'Content-Type':'application/json'}
  async function post(path,body={}) {
    const response=await fetch(launch.origin+'/api/'+path,{method:'POST',headers,body:JSON.stringify(body)})
    assert.equal(response.status,200,path)
    return response.json()
  }
  const code=new URLSearchParams(launch.hash.slice(1)).get('launch')
  headers.Authorization='Bearer '+code
  const {token}=await post('launch-session')
  headers.Authorization='Bearer '+token
  headers['Foltide-Generation']=(await post('library-generation')).generation
  return post
}

async function desktop(t,prepare) {
  const dir = await mkdtemp(join(tmpdir(),'foltide-quick-window-'))
  let app,closed
  t.after(async()=>{
    try {
      app?.stdin.end()
      await closed
    } finally { await rm(dir,{recursive:true,force:true,maxRetries:5}) }
  })
  const {build,clientEnv}=prepare ? await prepare(dir) : defaultBuild()
  app = spawn(join(build,'foltide.exe'),[
    '--control-stdio','--no-os-integration','--data-dir',join(dir,'data'),
  ],{cwd:dir,stdio:['pipe','pipe','inherit'],env:clientEnv})
  closed = new Promise((done,fail)=>{ app.once('close',done); app.once('error',fail) })
  const lines = createInterface({input:app.stdout})[Symbol.asyncIterator]()
  async function send(type,fields={}) {
    if (type) app.stdin.write(JSON.stringify({type,...fields})+'\n')
    const {value} = await lines.next()
    assert.ok(value,'桌面控制管道提前关闭')
    const state = JSON.parse(value)
    assert.ok(!state.error,state.error)
    return state
  }
  const key = (key,fields)=>send('key',{key,...fields})
  const ready = await send()
  assert.equal(ready.type,'ready')
  assert.equal(ready.osIntegration,false)
  const post=await connectLibrary(send)
  async function language(value) {
    await post('save-preferences',{...await post('preferences'),language:value})
    for (let i=0;i<80;i++) {
      if ((await send('status')).preferences.language===value) return
      await delay(40)
    }
    assert.fail('桌面端未收到语言偏好通知')
  }
  await language('zh-CN')
  const shown = await send('show')
  assert.equal(shown.visible,true)
  return {send,key,shown,closed,post,language}
}

function english({locale,ui}) {
  assert.equal(locale,'en')
  assert.equal(ui.lang,'en')
  assert.doesNotMatch([ui.text,...ui.labels].join('\n'),/\p{Script=Han}|\{\w+\}/u)
  assert.deepEqual(ui.overflow,[])
  return ui
}

test('R2-2c · WebView2 快捷窗热切中英文，三种尺寸保留操作、错误和输入',async t=>{
  const {send,key,shown,language}=await desktop(t)
  assert.equal(shown.ui.lang,'zh-CN')
  await language('en')
  for (const width of [442,390,340]) {
    await send('clear')
    const ui=english(await send('limits',width===442?{}:{field:String(width),value:'430'}))
    assert.equal(ui.width,width)
    if (width===442) assert.equal(ui.height,382)
    assert.equal(ui.saveLabel,'Collect')
    for (const label of ['Quick Collect','URL','Name','Collections','Tags','Notes','Source','Add to Inbox'])
      assert.ok(ui.text.includes(label),label)
    for (const label of ['Clear draft','Hide Quick Collect','Type or paste a URL','Leave blank for an automatic name','Get icon'])
      assert.ok(ui.labels.includes(label),label)
    const url='https://ocean.example/'+width
    const idle=english(await send('fill',{url}))
    assert.equal(idle.iconState,'idle')
    const fetching=english(await send('icon',{action:'hold',value:iconFixture(8)}))
    assert.deepEqual([fetching.iconState,fetching.icon],['fetching','Fetching…'])
    const updated=english(await send('icon',{action:'release'}))
    assert.deepEqual([updated.iconState,updated.icon],['updated','Updated'])
    const failed=english(await send('icon'))
    assert.deepEqual([failed.iconState,failed.icon,failed.hasImage],['retry','Retry',true])
    assert.match(failed.iconError,/original was kept/)
    const fields=[
      ['note','Note content','Why save this? Ctrl + Enter for a new line'],
      ['source','Source name','Source URL'],
      ['tags','Enter tags','Type or paste tags'],
      ['collections','Search or create a collection','Collection options'],
    ]
    for (const [field,...labels] of fields) {
      const expanded=english(await send('expand',{field}))
      if (width!==442) assert.ok(expanded.height<=430)
      for (const label of labels) assert.ok(expanded.labels.includes(label),label)
      if (field==='source') {
        const error=english(await key('Enter',{focus:'sourceUrl',sourceUrl:'bad'}))
        assert.match(error.sourceError,/source URL/)
        if (width!==442) assert.equal(error.height,430)
        await send('fill',{sourceUrl:''})
      }
      if (field==='tags') {
        const tags=english(await send('fill',{field:'tagInput',value:'test'}))
        assert.equal(tags.suggestion,'Add “test”')
        assert.ok(tags.labels.includes('1 tag suggestion'))
        await send('fill',{field:'tagInput',value:''})
      }
    }
    for (const value of ['All Resources','Pinned','Recent','Inbox','Trash']) {
      const rejected=await key('Enter',{field:'filter',focus:'filter',value})
      assert.equal(english(rejected).saveEnabled,false)
      assert.match(rejected.message,/collection name/i)
      assert.deepEqual(rejected.collectionNames,[])
    }
    await language('zh-CN')
    const restored=await send('inspect')
    assert.equal(restored.ui.lang,'zh-CN')
    assert.match(restored.message,/集合名/)
    assert.equal(restored.url,url)
    await language('en')
    assert.match(english(await send('inspect')).text,/collection name/i)
    const modal=english(await send('ask-clear'))
    assert.equal(modal.modalTitle,'Clear draft?')
    await send('cancel-clear')
    await send('clear')
    const invalid=english(await key('Enter',{url:'invalid'}))
    assert.match(invalid.urlError,/Check the URL/)
    assert.match(invalid.text,/Retry/)
    const saved=await key('Enter',{url})
    assert.match(english(saved).text,/Saved/)
    assert.equal(saved.result.changed,1)
    const existing=english(await send('fill',{url}))
    assert.match(existing.text,/View in Library/)
    assert.equal(existing.saveLabel,'Add')
  }
})

test('W1 · 隔离 WebView2 在临时目录运行，双主题布局、窗口截图和退出清理',async t=>{
  const {send,closed}=await desktop(t)
  const {ui:{udf,source}}=await send('inspect')
  assert.equal(source,'https://quick.foltide.local/index.html')
  assert.equal(dirname(resolve(udf)).toLowerCase(),resolve(tmpdir()).toLowerCase())
  assert.match(basename(udf),/^foltide-wv2-[\da-f]{32}$/i)
  await access(udf)
  for(const value of ['light','dark']) {
    await send('limits')
    const {ui}=await send('theme',{value})
    assert.equal(ui.theme,value)
    assert.deepEqual([ui.width,ui.height,ui.header,ui.footer,ui.iconWidth,ui.slotWidth],[442,382,46,56,82,28])
    for(const width of [390,340]) {
      const {ui:low}=await send('limits',{field:String(width),value:'430'})
      assert.deepEqual([low.width,low.header,low.footer,low.iconWidth],[width,35,42,25])
      assert.ok(low.height>0 && low.height<=430)
    }
  }
  for(const action of ['window','tray']) {
    const image=Buffer.from((await send('capture',{action})).png,'base64')
    assert.equal(image.subarray(0,8).toString('hex'),'89504e470d0a1a0a')
    assert.ok(image.readUInt32BE(16)>100 && image.readUInt32BE(20)>100)
  }
  assert.equal((await send('exit')).type,'exiting')
  assert.equal(await closed,0)
  await assert.rejects(access(udf),{code:'ENOENT'})
})

// Grayscale with alpha. Keep invisible samples opposite to the
// foreground so counting transparent pixels produces the wrong contrast.
function iconFixture(ink,opaque=false,size=16) {
  function chunk(name,data) {
    const bytes=Buffer.alloc(12+data.length)
    bytes.writeUInt32BE(data.length,0)
    bytes.write(name,4)
    data.copy(bytes,8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4)
    return bytes
  }
  const stride=size*2+1
  const samples=Buffer.alloc(size*stride)
  for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const i=stride*y+1+2*x
    const visible=opaque || x>=size/4 && x<3*size/4 && y>=size/4 && y<3*size/4
    samples[i]=visible ? ink : 255-ink
    samples[i+1]=visible ? 255 : 0
  }
  return 'data:image/png;base64,'+Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from([0,0,0,size,0,0,0,size,8,4,0,0,0])),
    chunk('IDAT',deflateSync(samples)),chunk('IEND',Buffer.alloc(0)),
  ]).toString('base64')
}

test('R2-4 · 快捷窗透明标撞色补底，满幅方块撞色描边，低清图按自然尺寸居中',async t=>{
  const {send}=await desktop(t)
  await send('fill',{url:'https://icon.example/图标'})
  for (const [ink,fullBleed,size] of [[8,false,16],[255,false,16],[8,false,64],[255,false,64],
    [8,true,64],[255,true,64],[8,true,16],[255,true,16]]) {
    await send('icon',{value:iconFixture(ink,fullBleed,size)})
    for (const theme of ['dark','light']) {
      await send('theme',{value:theme})
      await expectIcon(theme,ink,fullBleed,size)
    }
  }
  async function expectIcon(theme,ink,fullBleed,size) {
    const collision=theme==='dark' ? ink===8 : ink===255
    const backed=collision && !fullBleed
    const backing=backed ? (theme==='dark' ? 'light' : 'dark') : 'none'
    let ui
    for(let i=0;i<50;i++) {
      ui=(await send('inspect')).ui
      if (ui.imageNaturalWidth===size && ui.iconFullBleed===String(fullBleed)) break
      await delay(50)
    }
    assert.equal(ui.hasImage,true)
    assert.equal(ui.imageNaturalWidth,size)
    assert.equal(ui.slotWidth,28)
    assert.equal(ui.imageWidth,Math.min(size,backed?24:28))
    assert.equal(ui.iconFullBleed,String(fullBleed))
    assert.equal(ui.iconOverflow,'hidden')
    assert.ok(parseFloat(ui.iconRadius)>0)
    assert.equal(ui.iconBacking,backing)
    assert.equal(ui.iconPadding,backed?'2px':'0px')
    if (collision && fullBleed) {
      assert.match(ui.iconShadow,/inset/)
      assert.match(ui.iconShadow,/0px 0px 0px 1px/)
      assert.deepEqual(ui.iconFrame,['28px','28px'])
    } else assert.equal(ui.iconShadow,'none')
  }
})

test('R3 · 分隔符没有可添加标签，遮罩换肤和重排保留模态焦点',async t=>{
  const {send,key}=await desktop(t)
  await send('theme',{value:'light'})
  await send('expand',{field:'tags'})
  const input=await send('fill',{field:'tagInput',value:',，;'})
  assert.equal(input.ui.suggestion,null)
  await send('ask-clear')
  const light=await key('Tab')
  assert.equal(light.focus,'confirm')
  assert.ok(light.ui.backdropRed>150)
  const changed=await send('theme',{value:'dark'})
  assert.equal(changed.focus,'confirm')
  assert.equal(changed.ui.contentEnabled,false)
  assert.equal(changed.ui.theme,'dark')
  assert.ok(changed.ui.backdropRed>=0 && changed.ui.backdropRed<40)
  const compact=await send('limits',{field:'340',value:'430'})
  assert.equal(compact.ui.width,340)
  assert.equal(compact.ui.backdropWidth,340)
  assert.equal(compact.focus,'confirm')
  assert.equal(compact.ui.contentEnabled,false)
  assert.equal((await key('Tab')).focus,'close-confirm')
  assert.equal((await key('Tab')).focus,'cancel')
  assert.equal((await key('Shift+Tab')).focus,'close-confirm')
  assert.equal((await key('Esc')).focus,'clear')
  assert.equal((await send('inspect')).draft,true)
})

async function waitForNewAddress(send) {
  for (let i=0;i<50;i++) {
    if ((await send('inspect')).ui.iconEnabled) return
    await delay(100)
  }
  assert.fail('新网址查重完成后应开放站标')
}

test('R3 · 同址已收藏和回收站占用时禁用站标，Tab 跳过禁用与只读项',async t=>{
  const {send,key,post}=await desktop(t)
  const url='https://tide.example/回归'
  const png='data:image/png;base64,'+await readFile('tests/support/sample-icon.png','base64')
  const {item}=(await key('Enter',{url})).result
  async function checkTarget(bin) {
    // The async launch handoff and the command response may arrive in either order.
    const messages=[await send('open-library'),await Promise.race([send(),delay(10000,null,{ref:false})])]
    const handoff=messages.find(message=>message?.type==='restart')
    assert.ok(handoff && messages.some(message=>message?.ui),'应分别返回快捷窗状态和资源库定位链接')
    const target=new URLSearchParams(new URL(handoff.url).hash.slice(1))
    assert.equal(target.get('view'),'library')
    assert.equal(target.get('item'),item.id)
    assert.equal(target.get('bin'),bin?'1':null)
    assert.deepEqual([...target.keys()].sort(),bin?['bin','item','launch','view']:['item','launch','view'])
  }
  // Unlike fill(url), a keystroke does not wait for the debounced lookup.
  const unresolved=await key('Tab',{url,focus:'url'})
  assert.equal(unresolved.ui.iconEnabled,false,'查重返回前不得请求站标')
  const existing=await send('fill',{url})
  assert.equal(existing.ui.iconEnabled,false)
  assert.equal((await key('Tab',{focus:'url'})).focus,'open-library')
  assert.equal((await send('icon',{value:png})).ui.hasImage,false)
  await checkTarget(false)
  await send('clear')

  const command={kind:'delete',objectType:'resource',targetIds:[item.id],targetVersions:[item.version]}
  const {preview}=await post('preview-delete',command)
  await post('delete',{...command,op:crypto.randomUUID(),preview})
  const occupied=await send('fill',{url})
  assert.equal(occupied.message,'该资源已在回收站。')
  assert.equal(occupied.ui.iconEnabled,false)
  assert.equal((await send('icon',{value:png})).ui.hasImage,false)
  await checkTarget(true)
  const fresh=await key('Tab',{url:url+'二',focus:'url'})
  assert.equal(fresh.ui.iconEnabled,false)
  await waitForNewAddress(send)
  await send('icon',{action:'hold',value:png})
  await post('save',{op:crypto.randomUUID(),url:url+'二'})
  const found=await send('fill',{url:url+'二'})
  assert.ok(found.readOnlyTitle)
  const late=await send('icon',{action:'release'})
  assert.equal(late.ui.iconEnabled,false)
  assert.equal(late.ui.hasImage,false,'查到同址收藏后不得采纳暂挂的站标响应')
})

async function buildLostReplyClient(cwd) {
  // Only this temporary client drops the capture response. Build the same
  // WebView2 sources against the unmodified, isolated desktop-mode host.
  const client=await readFile('apps/desktop-app/HostClient.cs','utf8')
  const faulted=client
    .replace('Path.GetFullPath(Path.Combine(folder,"../../../../.."))','Environment.GetEnvironmentVariable("FoltideSource")!')
    .replace('response.EnsureSuccessStatusCode();',
      'response.EnsureSuccessStatusCode(); if (route=="capture") throw new IOException("Lost reply");')
  await writeFile(join(cwd,'HostClient.cs'),faulted)
  const project=await readFile('apps/desktop-app/Foltide.Desktop.csproj','utf8')
  await writeFile(join(cwd,'Probe.csproj'),project
    .replace('../host/ResourceAddress.cs','$(FoltideSource)/apps/host/ResourceAddress.cs')
    .replace('../../packages/design/tokens.json','$(FoltideSource)/packages/design/tokens.json')
    .replace('<ItemGroup>','<ItemGroup><Compile Include="$(FoltideSource)/apps/desktop-app/*.cs" Exclude="$(FoltideSource)/apps/desktop-app/HostClient.cs"/>'))
  // Run the actual allowlists without navigating the browser to an external destination.
  await writeFile(join(cwd,'QuickPolicyProbe.cs'),`static class QuickPolicyProbe
  {
      [System.Runtime.CompilerServices.ModuleInitializer]
      internal static void Verify()
      {
          const string root="https://quick.foltide.local/";
          if (!QuickWindow.AllowNavigation(root+"index.html") || !QuickWindow.AllowResource(root+"assets/app.js"))
              Fail("local assets");
          foreach (string target in new[] {root+"other.html", root+"index.html?next=1", "data:text/plain,hello"})
              if (QuickWindow.AllowNavigation(target)) Fail(target);
          foreach (string target in new[] {"file:///index.html", "https://other.example/index.html",
              "http://quick.foltide.local/index.html", "https://quick.foltide.local.other.example/index.html",
              "https://quick.foltide.local@other.example/index.html", "https://quick.foltide.local:444/index.html"})
              if (QuickWindow.AllowNavigation(target) || QuickWindow.AllowResource(target)) Fail(target);
      }
      static void Fail(string target)
      {
          Console.Error.WriteLine("Unexpected WebView2 policy for "+target);
          Environment.Exit(1);
      }
  }`)
  await copyFile(join(desktopRoot,'packages.lock.json'),join(cwd,'packages.lock.json'))
  const probeEnv={...env,FoltideSource:resolve('.')}
  const run=(...args)=>execFileSync(join(env.DOTNET_ROOT,'dotnet.exe'),args,
    {cwd,env:probeEnv,windowsHide:true,stdio:'inherit',timeout:60000})
  run('restore','--source',env.NUGET_PACKAGES,'--locked-mode','-p:NuGetAudit=false')
  run('build','--no-restore','--nologo','-o','out')
  return {build:join(cwd,'out'),clientEnv:probeEnv}
}

test('R3 · 宿主写入后丢回执，清空遮罩保留原目标和核对入口',async t=>{
  const {send,key,closed,language}=await desktop(t,buildLostReplyClient)
  const url='https://pending.example/棕榈'
  const saved=await key('Shift+Enter',{url,title:'棕榈'})
  assert.equal(saved.pending,true)
  const modal=await send('ask-clear')
  assert.equal(modal.ui.modalTitle,'清空草稿并保留核对入口？')
  assert.equal(modal.focus,'cancel')
  assert.equal((await key('Tab')).focus,'confirm')
  const cleared=await key('Enter')
  assert.equal(cleared.draft,false)
  assert.equal(cleared.pendingUrl,url)
  assert.equal(cleared.ui.saveEnabled,true)
  assert.equal((await send('fill',{focus:'check'})).focus,'check')
  await send('hide')
  assert.equal((await send('show')).pendingUrl,url)
  const checked=await key('Enter',{focus:'check'})
  assert.equal(checked.result.item.url,url)
  assert.equal(checked.result.inbox,true)
  assert.equal(checked.pending,false)
  assert.equal((await send('check')).result,null)

  assert.equal((await key('Enter',{url:url+'二'})).pending,true)
  const next=await send('fill',{url:url+'三'})
  assert.equal(next.ui.iconEnabled,false)
  const retained=await send('check')
  assert.equal(retained.url,url+'三')
  assert.equal(retained.pending,false)
  await waitForNewAddress(send)
  await send('clear')
  await language('en')
  await send('limits',{field:'340',value:'430'})
  const pending=english(await key('Enter',{url:'https://pending.example/verify'}))
  assert.equal(pending.saveLabel,'Check result')
  assert.match(pending.text,/Save needs verification/)
  assert.match(english(await send('ask-clear')).modalTitle,/check the result/)
  assert.equal((await key('Tab')).focus,'confirm')
  const confirmed=await key('Enter')
  assert.equal(confirmed.draft,false)
  assert.equal(confirmed.pendingUrl,'https://pending.example/verify')
  assert.equal(english(confirmed).saveLabel,'Check result')
  assert.equal(english(await send('check')).saveLabel,'Collect')
  assert.equal((await send('exit')).type,'exiting')
  assert.equal(await closed,0)
})

test('R2-2a · 快捷窗旧库等价集合优先原名，多个候选须按身份选择',async t=>{
  const id=crypto.randomUUID()
  await (await startHost(id,true)).stop()
  // Before Unicode 16, outlined I and ASCII I had distinct keys.
  const [outlined,plain]=seedLegacyCollections(id,['\u{1CCDE}nbox','Inbox'],name=>name.toLowerCase())
  const {send,key,closed}=await desktop(t,async dir=>{
    await mkdir(join(dir,'data'))
    await copyFile(join(dev,'tests',id,'library.sqlite3'),join(dir,'data','library.sqlite3'))
    return defaultBuild()
  })
  await send('fill',{url:'https://legacy.example/folder'})
  await send('expand')
  const pick=value=>key('Enter',{focus:'filter',field:'filter',value})
  const ambiguous=await pick('INBOX')
  assert.deepEqual(ambiguous.collectionIds,[])
  assert.match(ambiguous.message,/列表/)
  const selected=await key('Enter',{focus:'group'})
  assert.deepEqual(selected.collectionIds,[outlined.collection.id])
  assert.equal(selected.ui.saveEnabled,true)
  assert.deepEqual((await pick('Inbox')).collectionIds,[outlined.collection.id,plain.collection.id])
  await send('clear')
  await send('exit')
  assert.equal(await closed,0)
})

test('快捷收藏窗 · 展开、组词、批量标签、备注换行和连续收藏',async t=>{
  const {send,key,shown,closed}=await desktop(t)
  const shot = async (name,action='window')=>{
    if (!process.env.FOLTIDE_R3_EVIDENCE) return
    const {png}=await send('capture',{action})
    await writeFile(join(process.env.FOLTIDE_R3_EVIDENCE,name+'.png'),Buffer.from(png,'base64'))
  }
  await send('fill',{url:'https://island.example/潮汐',title:'潮汐图鉴'})
  await send('expand')
  for (const value of ['收集箱','  ＩＮＢＯＸ  ','\uFEFF ＩＮＢＯＸ \uFEFF','\u{1CCDE}nbox','tra\uA7F1h','all resources','Trash']) {
    const reserved=await key('Enter',{focus:'filter',field:'filter',value})
    assert.match(reserved.message,/集合名/)
    assert.equal(reserved.ui.saveEnabled,false)
    assert.deepEqual(reserved.collectionNames,[])
  }
  assert.equal((await key('Enter',{focus:'url'})).result,null)
  const picked=await key('Shift+Enter',{focus:'filter',field:'filter',value:'海洋'})
  assert.equal(picked.message,'')
  assert.equal(picked.ui.saveEnabled,true)
  assert.equal(picked.result,null,'集合搜索必须优先处理 Shift+Enter')
  assert.deepEqual(picked.collectionNames,['海洋'])
  assert.equal(picked.inbox,false)
  const fromOption=await key('Shift+Enter',{focus:'group'})
  assert.equal(fromOption.result,null)
  assert.deepEqual(fromOption.collectionNames,[])
  await send('expand',{field:'tags'})
  const oversized=await key('Enter',{focus:'tags',field:'tagInput',value:'A'.repeat(41)})
  assert.match(oversized.message,/40/)
  assert.equal(oversized.ui.saveEnabled,false)
  const tagged=await key('Shift+Enter',{focus:'tags',field:'tagInput',value:'＃图鉴'})
  assert.equal(tagged.message,'')
  assert.equal(tagged.ui.saveEnabled,true)
  assert.equal(tagged.result,null)
  assert.deepEqual(tagged.tagNames,['图鉴'])
  assert.equal(tagged.inbox,false)
  await send('fill',{field:'tagInput',value:'潮汐'})
  const fromSuggestion=await key('Shift+Enter',{focus:'suggest'})
  assert.equal(fromSuggestion.result,null)
  assert.deepEqual(fromSuggestion.tagNames,['图鉴','潮汐'])
  await send('clear')
  const limits=(width,height)=>send('limits',{field:String(width),value:String(height)})
  await send('theme',{value:'light'})
  await send('fill',{url:'https://island.example/潮汐',title:'潮汐图鉴'})
  await shot('light')
  await shot('tray-light','tray')
  await send('theme',{value:'dark'})
  await shot('dark')
  await shot('tray-dark','tray')
  const low=await limits(390,430)
  t.diagnostic('WinForms DeviceDpi = '+low.ui.dpi)
  assert.deepEqual([low.ui.width,low.ui.header,low.ui.footer,low.ui.iconWidth],[390,35,42,25])
  await send('expand',{field:'tags'})
  const ascii='W'.repeat(40)
  const wrap=await send('fill',{tags:[ascii,...Array.from({length:12},(_,i)=>'海洋观察'+i)].join('，'),field:'tagInput',value:'潮汐'})
  assert.ok(wrap.ui.chipHeight>30)
  assert.ok(wrap.ui.chipBottom<=wrap.ui.tagTop && wrap.ui.tagBottom<wrap.ui.suggestionTop)
  assert.equal(wrap.ui.suggestion,'添加「潮汐」')
  await shot('low-tags')
  assert.ok(wrap.ui.suggestionBottom<=wrap.ui.viewBottom,JSON.stringify(wrap.ui))
  assert.equal(wrap.ui.height,430)
  await send('fill',{tags:ascii,field:'tagInput',value:'山海'})
  await shot('ascii')
  await send('ask-clear')
  await shot('clear')
  await key('Tab')
  const cleared=await key('Enter')
  assert.equal(cleared.draft,false)
  assert.equal(cleared.focus,'url')
  const linesOfText='  潮汐记录\r\n'.repeat(30)+'\t最后   一行  '
  await send('fill',{note:linesOfText,url:'https://island.example/test'})
  await send('expand',{field:'note'})
  const folded=await key('Esc')
  assert.equal(folded.ui.noteSummary,'潮汐记录 '.repeat(30)+'最后 一行')
  assert.equal(folded.note,linesOfText)
  const reopened=await send('expand',{field:'note'})
  assert.equal(reopened.ui.noteCaret,linesOfText.length)
  assert.equal(reopened.ui.noteEndVisible,true)
  await shot('note')
  await key('Esc')
  const png='data:image/png;base64,'+await readFile('tests/support/sample-icon.png','base64')
  const loading=await send('icon',{action:'hold',value:png})
  assert.equal(loading.ui.icon,'获取中…')
  assert.equal(loading.ui.saveEnabled,false)
  await shot('loading')
  assert.equal((await key('Enter')).result,null)
  await send('fill',{url:'https://island.example/another'})
  const late=await send('icon',{action:'release'})
  assert.ok(late.ui.saveEnabled && !late.ui.hasImage)
  const refreshed=await send('icon',{value:png})
  assert.equal(refreshed.ui.icon,'已更新')
  assert.equal(refreshed.ui.hasImage,true)
  await shot('updated')
  await delay(1350)
  assert.equal((await send('inspect')).ui.icon,'更新图标')
  const broken=await send('icon',{value:'data:image/png;base64,!'})
  assert.ok(broken.ui.inlineError && broken.ui.hasImage,'无效图片不能让旧图误报为更新成功')
  const failure=await send('icon')
  assert.ok(failure.ui.inlineError && failure.ui.hasImage && failure.ui.saveEnabled)
  assert.equal(failure.ui.icon,'重试')
  assert.equal(failure.message,'')
  await shot('icon-error')
  const invalid=await key('Enter',{url:'invalid'})
  assert.equal(invalid.focus,'retry')
  assert.match(invalid.ui.urlError,/网址/)
  assert.equal(invalid.ui.iconError,'')
  await send('clear')
  await send('limits')
  await send('theme',{value:'light'})
  await send('expand')
  const collapsed = await key('Esc')
  assert.equal(collapsed.visible,true,'Esc 先收起集合，保留快捷窗')
  assert.equal(shown.focus,'url')
  const chinese = 'https://例子.example/demo'
  const first = await send('fill',{url:chinese,title:'山间'})
  assert.equal(first.site,'山')
  assert.equal(first.siteColor,3)
  const renamed = await send('fill',{title:'海岸'})
  assert.equal(renamed.site,'海')
  assert.equal(renamed.siteColor,first.siteColor)
  assert.equal(renamed.url,chinese)
  for (const target of [new URL(chinese).href,'https://例子.example:443/other',
    'http://例子.example:9010/demo','https://[2001:db8::1]:8443/demo']) {
    let hash=0
    for (const c of new URL(target).origin) hash=(hash*31+c.charCodeAt(0))>>>0
    assert.equal((await send('fill',{url:target})).siteColor,hash%6)
  }
  const url = 'https://lake.example/article?a=1&b=2#cloud'
  await send('fill',{url,title:'山脉'})
  assert.equal((await send('inspect')).site,'山')
  assert.equal((await send('fill',{title:'薄雾'})).site,'薄')
  assert.equal((await key('Enter',{repeat:true})).result,null)
  for (const stroke of ['Ctrl+Enter','Alt+Enter','Ctrl+Shift+Enter','Meta+Enter']) {
    const untouched=await key(stroke,{focus:'url'})
    assert.equal(untouched.result,null,stroke)
    assert.equal(untouched.url,url)
    assert.equal(untouched.inbox,false)
  }
  await send('expand',{field:'tags'})
  const long = '暖'.repeat(40)
  const batch = await send('fill',{tags:'＃海边，#灵感；工具、#海边\tC#\n'+long})
  assert.deepEqual(batch.tagNames,['海边','灵感','工具','C#',long])
  const ime = await key('Enter',{focus:'tags',composing:true,field:'tagInput',value:'中文'})
  assert.deepEqual(ime.tagNames,batch.tagNames)
  assert.equal(ime.result,null)
  for(const stroke of ['Shift+Enter','Esc']) {
    const composing=await key(stroke,{focus:'tags',composing:true})
    assert.deepEqual(composing.tagNames,batch.tagNames)
    assert.equal(composing.focus,'tags')
    assert.equal(composing.visible,true)
    assert.equal(composing.inbox,false)
    assert.equal(composing.result,null)
  }
  const chosen = await key('Enter',{focus:'tags'})
  assert.equal(chosen.tagNames.at(-1),'中文')
  assert.equal(chosen.result,null)
  await send('expand',{field:'note'})
  const memo = await key('Ctrl+Enter',{note:'第一行',focus:'note'})
  assert.match(memo.note,/^第一行\r?\n$/)
  assert.equal(memo.result,null)
  const hidden = await key('Esc')
  assert.equal(hidden.visible,true)
  assert.equal((await key('Esc')).visible,false)
  assert.equal((await send('show')).url,url)
  const saved = await key('Shift+Enter',{sourceName:'沿海笔记',sourceUrl:'https://source.example/2'})
  assert.equal(saved.result.changed,1)
  assert.equal(saved.result.inbox,true)
  assert.equal(saved.result.item.sourceName,'沿海笔记')
  assert.equal(saved.result.item.sourceUrl,'https://source.example/2')
  assert.equal(saved.result.item.note,memo.note)
  assert.equal(saved.result.tags.length,6)
  assert.equal(saved.draft,false)
  assert.equal(saved.focus,'url')
  assert.equal(saved.visible,true)
  const again = await key('Enter',{url:url+'2'})
  assert.equal(again.result.changed,1)
  assert.equal(again.result.inbox,false)
  assert.notEqual(again.result.item.id,saved.result.item.id)
  const failed = await key('Shift+Enter',{url:url+'3',note:'待确认',sourceUrl:'https://bad origin.example/'})
  assert.equal(failed.inbox,true)
  assert.equal(failed.focus,'retry')
  assert.match(failed.ui.sourceError,/来源/)
  assert.equal(failed.ui.sourceDescription,failed.ui.sourceError)
  await shot('source-error')
  assert.equal(failed.note,'待确认')
  const modal=await send('ask-clear')
  assert.equal(modal.focus,'cancel')
  assert.equal(modal.ui.modalTitle,'清空草稿？')
  assert.equal(modal.ui.contentEnabled,false)
  assert.equal((await key('Tab')).focus,'confirm')
  assert.equal((await key('Tab')).focus,'close-confirm')
  assert.equal((await key('Shift+Tab')).focus,'confirm')
  assert.equal((await key('Esc')).focus,'clear')
  await send('ask-clear')
  await key('Shift+Tab')
  assert.equal((await key('Enter')).focus,'clear')
  await send('ask-clear')
  const cancelled = await send('cancel-clear')
  assert.equal(cancelled.focus,'clear')
  assert.equal(cancelled.note,'待确认')
  const corrected=await send('fill',{sourceUrl:'',inbox:false})
  assert.equal(corrected.ui.sourceDescription,'来源网址')
  const retried = await send('retry')
  assert.equal(retried.result.changed,1)
  assert.equal(retried.result.inbox,false)
  const retained = await key('Enter',{url,note:'另一份正文',newCollections:['新资料']})
  assert.equal(retained.result.existing,true)
  assert.equal(retained.result.item.id,saved.result.item.id)
  assert.equal(retained.result.item.note,memo.note)
  assert.equal(retained.note,'另一份正文')
  assert.deepEqual(retained.collectionIds,[])
  assert.deepEqual(retained.collectionNames,['新资料'])
  assert.equal((await key('Enter')).result,null,'已写入的增量不得再发一次')
  await send('clear')
  const encoded = 'https://lake.example/%E8%A7%82%E5%AF%9F#%E6%B5%B7%2F'
  const auto = await key('Enter',{url:encoded})
  assert.equal(auto.result.item.title,encoded.slice(8))
  const preview = await send('fill',{url:encoded})
  assert.equal(preview.readOnlyTitle,'lake.example/观察#海%2F')
  assert.equal(preview.url,encoded)
  assert.equal(preview.title,'')
  assert.equal(preview.ui.iconEnabled,false)
  assert.equal((await key('Tab',{focus:'url'})).focus,'open-library')
  await send('clear')
  assert.equal((await send('exit')).type,'exiting')
  assert.equal(await closed,0)
})
