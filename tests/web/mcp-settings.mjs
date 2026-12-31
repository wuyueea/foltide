import assert from 'node:assert/strict'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { openLibrary } from '../../tools/browser.mjs'
import { dev, startHost } from '../../tools/host.mjs'

const button = (root,name)=>root.getByRole('button',{name,exact:true})
const focused = locator=>locator.evaluate(el=>document.activeElement===el)
const group = 'Atlas'
const title = 'Private trail map'
const url = 'https://atlas.example/private-map'

// Playwright can include snapshots of resolved elements in failure messages.
function mcpTest(name,run) {
  test(name,async t=>{
    try { await run(t) }
    catch (error) {
      const redact = text=>text.replace(/[a-f\d]{32,}/gi,'[redacted]')
      const safe = Error(redact(error.message))
      safe.stack = redact(error.stack)
      throw safe
    }
  })
}

async function open(t,english=false) {
  const id = crypto.randomUUID()
  const host = await startHost(id,true)
  let closeBrowser
  let errors = 0
  t.after(async ()=>{
    await closeBrowser?.()
    await host.stop()
    await rm(join(dev,'tests',id),{recursive:true,force:true,maxRetries:3})
    assert.equal(errors,0,'Unexpected browser errors')
  })
  const {page,close} = await openLibrary(host,true,async page=>{
    page.setDefaultTimeout(10000)
    page.on('pageerror',()=>errors++)
    page.on('console',msg=>{
      if (msg.type()!=='error') return
      // The development host has no desktop session.
      if (msg.location().url===host.origin+'/api/desktop-resume' &&
          msg.text().startsWith('Failed to load resource: the server responded with a status of 404 ')) return
      errors++
    })
    await page.context().route('**/*',route=>new URL(route.request().url()).origin===host.origin
      ? route.continue() : route.abort())
    await page.emulateMedia({colorScheme:'light'})
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{
        if (window.denyCopy) throw Error('Clipboard unavailable')
        window.copied=value
      }}})
    })
  })
  closeBrowser=close
  await button(page,'设置').click()
  if (english) {
    for (const [label,key,value] of [['English','language','en'],['Dark','theme','dark']]) {
      const [saved]=await Promise.all([page.waitForResponse('**/api/save-preferences'),button(page,label).click()])
      assert.equal((await saved.json())[key],value)
      assert.equal(await button(page,label).getAttribute('aria-pressed'),'true')
    }
    await page.setViewportSize({width:390,height:480})
    await page.locator('html[lang=en][data-mode=dark]').waitFor()
    await page.locator('.settings-menu').click()
  }
  await page.evaluate(()=>{
    const setItem=Storage.prototype.setItem
    Storage.prototype.setItem=function(key,value) {
      if (/[a-f\d]{64}/i.test(key+value)) window.credentialWritten=true
      return setItem.call(this,key,value)
    }
  })
  await button(page.locator('.settings-nav'),english?'AI & MCP':'AI 与 MCP').click()
  const section = page.locator('.mcp-settings')
  const clients = section.locator('.extension-client')
  const endpoint = host.origin+'/mcp'
  await section.getByText(endpoint,{exact:true}).waitFor()
  const name = section.getByRole('textbox',{name:english?'Client name':'客户端名称',exact:true})
  const secret = section.getByRole('textbox',{name:english?'Token':'令牌',exact:true})
  const create = button(section,english?'Create token':'创建令牌')
  const radio = label=>section.getByRole('radio',{name:label,exact:true})
  assert.ok(await radio(english?'Read-only (recommended)':'仅只读（推荐）').isChecked())
  async function issue(client,organize=false,submit=()=>create.click()) {
    await name.fill(client)
    if (organize) await radio(english?'Allow organize':'允许整理').check()
    const [response] = await Promise.all([
      page.waitForResponse('**/api/mcp/clients/create'),
      submit(),
    ])
    assert.equal(response.status(),200)
    const grant = await response.json()
    assert.equal(grant.scope,organize?'organize':'read-only')
    await secret.waitFor()
    assert.ok(await secret.evaluate(input=>input.readOnly && input===document.activeElement &&
      input.selectionStart===0 && input.selectionEnd===input.value.length))
    const token = await secret.inputValue()
    assert.ok(/^[A-F0-9]{64}$/.test(token) && token===grant.token)
    await clients.filter({hasText:client}).waitFor()
    await checkStorage(page)
    return token
  }
  return {page,section,clients,endpoint,name,secret,create,issue,directory:join(dev,'tests',id)}
}

// Never include credentials, configuration text or the DOM in assertion diagnostics.
async function checkStorage(page) {
  assert.ok(await page.evaluate(()=>!window.credentialWritten && [localStorage,sessionStorage].every(store=>store.length===0)))
}
async function checkHidden(page) {
  await checkStorage(page)
  assert.ok(await page.evaluate(()=>![document.body.innerHTML,
    ...Array.from(document.querySelectorAll('input,textarea'),input=>input.value)]
    .some(text=>/[a-f0-9]{64}/i.test(text))))
}

async function configs(page,section,token,endpoint,english=false) {
  await button(section,english?'Copy token':'复制令牌').click()
  assert.ok(await page.evaluate(expected=>window.copied===expected,token))
  for (const protocol of ['Streamable HTTP','Stdio']) {
    const card = section.locator('details').filter({has:page.getByText(protocol,{exact:true})})
    await card.locator('summary').click()
    await button(card,english?'Copy config':'复制配置').click()
    const valid = await page.evaluate(({protocol,token,endpoint})=>{
      const text=window.copied
      if (text.split(token).length!==2) return false
      let server
      try { server=JSON.parse(text).mcpServers.foltide } catch { return false }
      if (protocol==='Streamable HTTP') return server?.type==='http' &&
        server.url===endpoint && server.headers?.Authorization==='Bearer '+token
      const folder=document.documentElement.lang==='en'?'<Foltide folder>':'<Foltide目录>'
      return server?.env?.FOLTIDE_MCP_TOKEN===token && server.env.FOLTIDE_MCP_URL===endpoint &&
        server.command===folder+'/runtime/dotnet.exe' && server.args?.length===2 &&
        server.args[0]===folder+'/Foltide.Host.dll' && server.args[1]==='--mcp-stdio' &&
        !JSON.stringify(server.args).includes(token)
    },{protocol,token,endpoint})
    assert.ok(valid,protocol+' configuration')
  }
  await checkStorage(page)
}

async function rpc(endpoint,token,method,params,status=200,expectedError=false) {
  const response = await fetch(endpoint,{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})})
  assert.equal(response.status,status)
  if (status===200) {
    const {result}=await response.json()
    assert.ok(result && !!result.isError===expectedError,params?.name ?? method)
    return result
  }
}

async function organize(endpoint,token) {
  const call = async (name,args)=>(await rpc(endpoint,token,'tools/call',{name,arguments:args})).structuredContent
  const plan = await call('plan_organization',{operations:[
    {kind:'create_collection',ref:'group',name:group},
    {kind:'capture_resource',ref:'map',url,title},
    {kind:'add_to_collection',collectionId:'group',resourceIds:['map']},
  ]})
  assert.ok(plan.planId && plan.requiresUserConfirmation && plan.willCreateSnapshot)
  const result = await call('apply_organization',{planId:plan.planId,confirm:true})
  assert.ok(result.applied && result.changed && result.snapshotId)
}

async function revoke(page,trigger,action) {
  const dialog=page.getByRole('dialog')
  await trigger.press('Enter')
  await dialog.waitFor()
  assert.ok(await focused(button(dialog,'取消')))
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'detached'})
  assert.ok(await focused(trigger))
  await trigger.press('Enter')
  await button(dialog,action).click()
  await dialog.waitFor({state:'detached'})
}

mcpTest('R2-3b · 主页面创建、复制、隐藏、真实整理、审计与快照预览、B5 更新及撤销',async t=>{
  const {page,section,clients,endpoint,name,secret,create,issue}=await open(t)
  const empty=section.getByText(/暂无已授权的 AI 客户端，MCP 当前未启用/)
  await empty.waitFor()
  await section.getByText(/暂无 AI 整理记录/).waitFor()
  assert.equal(await clients.count(),0)
  const copy=button(section,'复制地址')
  await page.evaluate(()=>{window.denyCopy=true})
  await copy.click()
  await section.getByText('复制失败，请选中文字手动复制。').waitFor()
  await page.evaluate(()=>{window.denyCopy=false})
  await copy.click()
  assert.ok(await page.evaluate(endpoint=>window.copied===endpoint,endpoint))
  await copy.locator('.lucide-check').waitFor()

  let requests=0
  page.on('request',r=>{if (r.url().endsWith('/api/mcp/clients/create')) requests++})
  for (const bad of ['',' \u200b','a\tb','岸'.repeat(41)]) {
    await name.fill(bad)
    await create.click()
    await section.getByRole('alert').waitFor()
    assert.ok(await focused(name))
    assert.equal(await name.getAttribute('aria-invalid'),'true')
    assert.ok(await name.evaluate(el=>document.getElementById(el.getAttribute('aria-describedby'))?.innerText.length>0))
    await name.fill('Reader')
    assert.notEqual(await name.getAttribute('aria-invalid'),'true')
    assert.equal(await section.getByRole('alert').count(),0)
  }
  for (const extra of [{isComposing:true},{keyCode:229},{repeat:true}]) {
    for (const key of ['Enter','Escape']) await name.dispatchEvent('keydown',{key,...extra})
    assert.ok(await focused(name))
  }
  assert.equal(requests,0)
  const reader=await issue('Reader',false,()=>create.evaluate(el=>{el.click(); el.click()}))
  assert.equal(requests,1)
  const {tools}=await rpc(endpoint,reader,'tools/list')
  assert.deepEqual(tools.map(tool=>tool.name).sort(),['get_resource','library_overview','search_resources'])
  await configs(page,section,reader,endpoint)
  const hide=button(section,'我已保存，隐藏令牌')
  await hide.click()
  await secret.waitFor({state:'detached'})
  await checkHidden(page)
  const other=await issue('Other',false,()=>name.press('Enter'))
  await hide.click()
  const planner=await issue('Planner',true)
  await button(page,'外观与布局').click()
  await checkHidden(page)
  await button(page,'AI 与 MCP').click()
  await clients.filter({hasText:'Planner'}).waitFor()
  assert.equal(await clients.count(),3)
  assert.equal(await secret.count(),0)
  await checkHidden(page)

  await organize(endpoint,planner)
  await button(section,'刷新列表').click()
  const audit=section.locator('.mcp-audit')
  await audit.getByText(/已应用/).waitFor()
  assert.ok(await audit.evaluate(el=>{
    const text=el.innerText
    return text.includes('新建集合 1 · 新增收藏 1 · 归属变更 1') && !/ 0(?:\s|$)/.test(text) &&
      text.includes('已生成“AI 整理前”保护快照') && text.includes('设置 → 数据管理 → 本地快照')
  }))
  assert.ok(await audit.evaluate((el,privateData)=>privateData.every(value=>!el.outerHTML.includes(value)),[title,url,group]))
  await checkHidden(page)

  await button(page,'数据管理').click()
  await page.locator('.library-counts > div').filter({has:page.getByText('资源',{exact:true})})
    .getByText('1',{exact:true}).waitFor()
  await button(page,'查看快照').click()
  const snapshot=page.locator('.snapshot-drawer li').filter({hasText:'AI 整理前'})
  const restore=button(snapshot,'恢复快照…')
  await restore.click()
  const preview=page.getByRole('dialog',{name:'整库恢复'})
  await preview.getByText(/AI 整理前快照/).waitFor()
  assert.ok(await focused(button(preview,'取消')))
  assert.deepEqual(await preview.locator('tbody tr td:first-of-type').allTextContents(),['1','0'])
  await page.keyboard.press('Escape')
  await preview.waitFor({state:'detached'})
  assert.ok(await focused(restore))
  await button(page.locator('.settings-dest'),'资源库').click()
  await button(page,group).click()
  await button(page,'查看 '+title).waitFor()

  await button(page,'设置').click()
  await button(page,'AI 与 MCP').click()
  const first=clients.filter({hasText:'Reader'})
  await revoke(page,button(first,'撤销'),'确认撤销')
  await first.waitFor({state:'detached'})
  assert.equal(await clients.count(),2)
  await rpc(endpoint,reader,'ping',undefined,401)
  for (const token of [planner,other]) await rpc(endpoint,token,'ping')
  await revoke(page,button(section,'全部撤销…'),'确认全部撤销')
  await empty.waitFor()
  assert.equal(await clients.count(),0)
  for (const token of [planner,other]) await rpc(endpoint,token,'ping',undefined,401)
  await checkHidden(page)
})

mcpTest('R2-3b · 保留无关令牌卡，撤销对应令牌或全部撤销时立即清除明文',async t=>{
  const {page,section,clients,endpoint,secret,issue}=await open(t)
  const reader=await issue('Reader')
  await button(section,'我已保存，隐藏令牌').click()
  const planner=await issue('Planner',true)
  const single=client=>revoke(page,button(clients.filter({hasText:client}),'撤销'),'确认撤销')
  await single('Reader')
  await rpc(endpoint,reader,'ping',undefined,401)
  assert.ok(await secret.inputValue()===planner)
  await single('Planner')
  assert.equal(await secret.count(),0)
  await checkHidden(page)
  await rpc(endpoint,planner,'ping',undefined,401)
  const other=await issue('Other')
  await revoke(page,button(section,'全部撤销…'),'确认全部撤销')
  assert.equal(await secret.count(),0)
  await checkHidden(page)
  await rpc(endpoint,other,'ping',undefined,401)
})

mcpTest('R2-3b · 保护快照失败与失效计划分别显示失败和已拒绝，无变更或快照承诺',async t=>{
  const {page,section,endpoint,issue,directory}=await open(t)
  const token=await issue('Planner',true)
  await button(section,'我已保存，隐藏令牌').click()
  const {structuredContent:{planId}}=await rpc(endpoint,token,'tools/call',{
    name:'plan_organization',arguments:{operations:[{kind:'capture_resource',url,title}]},
  })
  assert.ok(planId)
  // Block snapshot creation only inside this test's fresh library.
  await writeFile(join(directory,'snapshots'),'blocked',{flag:'wx'})
  const apply={name:'apply_organization',arguments:{planId,confirm:true}}
  for (const reason of ['storage-unavailable','unknown-plan']) {
    const {structuredContent}=await rpc(endpoint,token,'tools/call',apply,200,true)
    assert.equal(structuredContent.error,reason)
  }
  await button(section,'刷新列表').click()
  const audit=section.locator('.mcp-audit')
  for (const status of ['失败','已拒绝']) {
    const row=audit.locator('article').filter({hasText:status})
    await row.getByText('无变更',{exact:true}).waitFor()
    await row.getByText('apply_organization',{exact:true}).waitFor()
  }
  assert.equal(await audit.getByText(/快照/).count(),0)
  await checkHidden(page)
})

async function englishLayout(page) {
  const problems=await page.evaluate(async ()=>{
    await document.fonts.ready
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    const attributes=['aria-label','title','placeholder','aria-description']
    const text=[document.body.innerText,...Array.from(document.querySelectorAll('[aria-label],[title],[placeholder],[aria-description]'),
      node=>attributes.map(key=>node.getAttribute(key)).join(' '))].join('\n')
    const errors=/\p{Script=Han}|\{\w+\}/u.test(text)?['Untranslated text']:[]
    const watch='html,body,#root,main,section,.settings-scroll,.settings-content,.mcp-settings *,.snapshot-drawer,button'
    for (const node of document.querySelectorAll(watch)) {
      if (!node.clientWidth || node.matches('input,textarea') || node.closest('.sr-only')) continue
      if (node.scrollWidth>node.clientWidth+1) errors.push([node.tagName,node.clientWidth,node.scrollWidth])
    }
    return errors
  })
  assert.deepEqual(problems,[])
}

mcpTest('R2-3b · AI & MCP and Data Management in English, 390 × 480, dark theme',async t=>{
  const {page,section,endpoint,issue}=await open(t,true)
  await englishLayout(page)
  const token=await issue('Planner'+'W'.repeat(33),true)
  await configs(page,section,token,endpoint,true)
  await englishLayout(page)
  await button(section,'Done, hide token').click()
  await organize(endpoint,token)
  await button(section,'Refresh list').click()
  await section.locator('.mcp-audit').getByText(/Applied/).waitFor()
  await englishLayout(page)
  await checkHidden(page)
  await page.locator('.settings-menu').click()
  await button(page.locator('.settings-nav'),'Data Management').click()
  await button(page,'View snapshots').click()
  await page.locator('.snapshot-drawer li').filter({hasText:'Before AI organization'}).waitFor()
  await englishLayout(page)
})
