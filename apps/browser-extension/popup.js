const $ = id=>document.getElementById(id)
const {session} = chrome.storage
const fields = ['title','note','sourceName','sourceUrl']
const panels = Array.from(document.querySelectorAll('#capture details'))
const main = document.querySelector('main')
const buttons = Array.from($('actions').children)
const clean = name=>name.replaceAll('\u200b','').trim()
const key = name=>clean(name).normalize('NFKC').toLowerCase()
const splitTags = text=>text.split(/[,，;；、\n\r\t]/).map(name=>clean(name).replace(/^[#＃\s]+/u,'')).filter(Boolean)
const text = (id,value)=>{ $(id).textContent = value ?? '' }
function element(tag,content) {
  const el = document.createElement(tag)
  if (content) el.textContent = content
  return el
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
  svg.setAttribute('aria-hidden','true')
  const use = document.createElementNS(svg.namespaceURI,'use')
  use.setAttribute('href','#'+name)
  svg.append(use)
  return svg
}
function button(label,click) {
  const el = element('button',label)
  el.type = 'button'
  el.onclick = click
  return el
}
function groupIcon(group) {
  const svg = icon($(group.icon) instanceof SVGSymbolElement ? group.icon : 'Folder')
  svg.dataset.color = group.color ?? 'blue'
  return svg
}
function validUrl(value) {
  if (!value || value.length>2048 || !/^https?:\/\//i.test(value) || !URL.canParse(value)) return false
  const address = new URL(value)
  return !address.username && !address.password
}
// Match the worker's service() boundary. A fragment chooses a view in the
// library, never a session. Authorization stays with the destination tab.
function serviceLink(id,origin,route) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(origin)
  if (match && Number(match[1])<=65535 && match[0]===origin) $(id).href = origin+'/'+route
  else $(id).removeAttribute('href')
}
function pairInputs() {
  serviceLink('toSettings',$('origin').value.trim(),'#view=extension-settings')
  $('connect').disabled = !$('code').value.trim()
}

let tab, url, draftKey, state, draft, editing, active, expectedId, busy, focusAfter
let keyboard = false
document.addEventListener('pointerdown',()=>{ keyboard = false },true)
document.addEventListener('keydown',()=>{ keyboard = true },true)
let writing = Promise.resolve()
let handedOff
let collections = [], tags = [], selectedTags = []
const show = (...ids)=>{ for (const id of ids) $(id).hidden = false }
function actions(...ids) {
  ids = ids.filter(Boolean)
  for (const el of buttons) el.hidden = !ids.includes(el.id)
  $('actions').hidden = !ids.length
  if (!editing) {
    // Flush the previous view so returning from one summary to another
    // starts a new entrance without delaying focus or accepting input.
    void main.offsetWidth
    main.classList.add('summary')
  }
}
function feedback(message,kind='',...invalid) {
  for (const el of document.querySelectorAll('[aria-invalid]')) {
    el.removeAttribute('aria-invalid')
    el.removeAttribute('aria-describedby')
  }
  const formError = editing && kind==='error'
  text('formError',formError?message:'')
  $('feedback').hidden = formError
  text('feedback',message)
  for (const id of invalid) {
    $(id).setAttribute('aria-invalid','true')
    $(id).setAttribute('aria-describedby',formError?'formError':'feedback')
  }
  if (formError) return
  if (message && kind!=='sr-only')
    $('feedback').prepend(icon(kind==='warning'?'Clock':kind==='error'?'TriangleAlert':'CircleCheck'))
  $('feedback').className = kind
  if (kind!=='sr-only') main.scrollTop = 0
}
function linkNotice(message) {
  const notice = $('lastLink')
  text('lastLink',message)
  if (!message) return
  const error = /请先配对|回收站|失败|受阻|未保存/.test(message)
  const waiting = /暂存|待同步|待核对|待处理/.test(message)
  notice.setAttribute('role','status')
  notice.className = error?'notice error':waiting?'warning':'notice'
  notice.prepend(icon(error?'TriangleAlert':waiting?'Clock':'CircleCheck'))
}
function focus(el) {
  if (busy) focusAfter = el
  else el.focus()
}
async function send(message) {
  const result = await chrome.runtime.sendMessage(message)
  if (!result || result.error) throw Error()
  return result
}
async function perform(action,indicator,progress) {
  if (busy) return
  busy = true
  const origin = document.activeElement
  const label = indicator?.textContent
  if (indicator) {
    indicator.setAttribute('aria-busy','true')
    indicator.replaceChildren(icon('LoaderCircle'),progress)
  }
  const controls = [$('actions'),$('menuToggle'),$('back'),$('pair'),$('capture'),$('pending'),$('waitingCount'),$('library')]
  for (const el of controls) el.inert = true
  try { await action() }
  catch {
    if (handedOff) requestReadback()
    else feedback('操作中断，请刷新面板核对待同步记录。','error')
    if (!state) {
      show('menuToggle')
      for (const id of ['queueToggle','cancel','disconnect']) $(id).hidden = true
      focus($('menuToggle'))
    }
  }
  finally {
    if (indicator) {
      indicator.removeAttribute('aria-busy')
      if (indicator.textContent===progress) indicator.textContent = label
    }
    $('skeleton').hidden = true
    busy = false
    for (const el of controls) el.inert = false
    ;(focusAfter || origin)?.focus({preventScroll:true})
    focusAfter = null
  }
}

// Only the editable delta belongs to this draft. Locked relationships are
// read again from lookup on every open, never promoted to a pending change.
function values() {
  const groups = collections.filter(item=>item.selected && !item.locked)
  const chosen = selectedTags.filter(item=>!item.locked)
  const input = {
    collectionIds:groups.filter(x=>x.id).map(x=>x.id),
    newCollections:groups.filter(x=>!x.id).map(x=>x.name),
    tagIds:chosen.filter(x=>x.id).map(x=>x.id),
    newTags:chosen.filter(x=>!x.id).map(x=>x.name),
  }
  if ($('inbox').checked && !$('inbox').disabled) input.inbox = true
  if (expectedId) input.expectedId = expectedId
  else {
    for (const id of fields) input[id] = $(id).value
    if (draft?.value.description) input.description = draft.value.description
  }
  return input
}
function remember({keepError=false}={}) {
  if (!editing || busy) return
  if (!keepError && $('formError').textContent) {
    feedback('','sr-only')
    text('save',saveLabel())
  }
  updateCounts()
  const value = values()
  const pristine = !value.collectionIds.length && !value.newCollections.length && !value.tagIds.length &&
    !value.newTags.length && !value.inbox && !$('tagInput').value &&
    (expectedId || value.title===(tab.title ?? '') && !value.note && !value.sourceName && !value.sourceUrl && !value.description)
  if (pristine && (!active || expectedId)) {
    $('cancel').disabled = true
    if (draft) {
      draft = null
      writing = session.remove(draftKey).catch(()=>feedback('未能清除原草稿，请刷新核对。','error'))
    }
    return
  }
  draft = {
    value,libraryId:state.libraryId,until:Date.now()+900000,draftId:crypto.randomUUID(),
    tagInput:$('tagInput').value,
    groups:collections.filter(x=>x.id && !x.locked && x.selected).map(({id,name})=>({id,name})),
    tags:selectedTags.filter(x=>x.id && !x.locked).map(({id,name})=>({id,name})),
  }
  $('cancel').disabled = false
  writing = session.set({[draftKey]:draft}).catch(()=>feedback('本次草稿无法暂存，请勿关闭面板。','error'))
}
function updateCounts() {
  const groups = collections.filter(x=>x.selected)
  const names = list=>list.map(x=>x.name).join('、')
  const briefs = [
    ['groupCount',names(groups),'选择集合'],['tagCount',selectedTags.map(x=>'#'+x.name).join('  ') || $('tagInput').value,'添加标签'],
    ['noteBrief',$('note').value,'写备注'],['sourceBrief',$('sourceName').value || $('sourceUrl').value,'添加来源'],
  ]
  for (const [id,value,placeholder] of briefs) {
    text(id,value || placeholder)
  }
  $('title').title = $('title').value
  fallback()
  const selected = groups.concat(selectedTags)
  const stale = selected.some(x=>x.missing)
  const changed = $('inbox').checked && !$('inbox').disabled || selected.some(x=>!x.locked) || !!splitTags($('tagInput').value).length
  $('save').disabled = stale || !!expectedId && !changed || $('getIcon').dataset.state==='busy'
  if (stale) feedback('部分归属已失效，请移除失效项后重新选择。','error')
  else if ($('feedback').textContent.startsWith('部分归属已失效')) feedback('')
}

function addGroup(group,checked) {
  const row = button('',()=>toggleGroup(group))
  row.onmousedown = event=>event.preventDefault()
  const name = element('span',group.name)
  name.className = 'label'
  row.title = group.name
  row.value = group.id ?? 'new:'+group.name
  row.disabled = !!group.locked
  row.append(groupIcon(group),name)
  const hint = group.missing?'已失效':!group.id?'待新建':''
  if (hint) row.append(element('small',hint))
  const indicator = icon(group.locked?'LockKeyhole':'Check')
  indicator.classList.add('indicator')
  if (group.locked) row.setAttribute('aria-label',group.name+'，已关联')
  row.append(indicator)
  group.selected = checked || !!group.locked
  row.setAttribute('aria-pressed',String(group.selected))
  indicator.toggleAttribute('hidden',!group.selected)
  group.row = row
  $('groups').append(row)
  collections.push(group)
}
function toggleGroup(group) {
  if (group.locked) return
  group.selected = !group.selected
  group.row.setAttribute('aria-pressed',String(group.selected))
  group.row.querySelector('.indicator').toggleAttribute('hidden',!group.selected)
  remember()
  $('filter').focus()
}
function filterGroups() {
  const query = key($('filter').value)
  let match
  for (const item of collections) {
    const name = key(item.name)
    item.row.hidden = !name.includes(query)
    if (name===query) match = item
  }
  $('create').hidden = !query || !!match
  text('createLabel','新建「'+clean($('filter').value)+'」')
  return match
}
function chooseGroup() {
  const name = clean($('filter').value)
  const match = filterGroups()
  if (match) return toggleGroup(match)
  if (!name) return collections[0]?.row.click()
  if (Array.from(name).length>40 || ['全部资源','已固定','收集箱','最近收藏','回收站'].includes(name)) {
    feedback('请换用 40 字以内的非系统集合名。','error','filter')
    $('filter').focus()
    return
  }
  addGroup({name},true)
  $('filter').value = ''
  filterGroups()
  remember()
  $('filter').focus()
  collections.at(-1).row.scrollIntoView({block:'nearest'})
}
$('create').onclick = chooseGroup
$('filter').oninput = ()=>{
  if ($('filter').hasAttribute('aria-invalid')) feedback('','sr-only')
  filterGroups()
}

function suggest() {
  const query = key(splitTags($('tagInput').value)[0] ?? '')
  const box = $('suggestions')
  box.replaceChildren()
  $('tagInput').removeAttribute('aria-activedescendant')
  const selected = new Set(selectedTags.map(x=>key(x.name)))
  const found = tags.filter(x=>key(x.name).includes(query) && !selected.has(key(x.name)))
  for (const tag of found.slice(0,7)) {
    const choice = button('# '+tag.name,()=>acceptTags(tag.name))
    choice.value = tag.id
    box.append(choice)
  }
  if (query && !selected.has(query) && !found.some(x=>key(x.name)===query)) {
    const create = button('添加「'+splitTags($('tagInput').value)[0]+'」',()=>acceptTags())
    create.className = 'create'
    box.append(create)
  }
  $('tagInput').setAttribute('aria-expanded',String(!!box.childElementCount))
  Array.from(box.children).forEach((option,index)=>{
    option.id = 'suggestion-'+index
    option.setAttribute('role','option')
    option.onmousedown = event=>event.preventDefault()
  })
}
function tagKey(event) {
  const {key} = event
  const choices = Array.from($('suggestions').children).filter(el=>el.value)
  const current = $('suggestions').querySelector('[aria-selected=true]')
  if (choices.length && ['ArrowUp','ArrowDown'].includes(key)) {
    event.preventDefault()
    const index = current ? choices.indexOf(current) : key==='ArrowUp'?0:-1
    const next = choices[(index+(key==='ArrowUp'?-1:1)+choices.length)%choices.length]
    current?.removeAttribute('aria-selected')
    next.setAttribute('aria-selected','true')
    $('tagInput').setAttribute('aria-activedescendant',next.id)
    next.scrollIntoView({block:'nearest'})
  } else if (['Enter',',','，',';','；','、'].includes(key)) {
    event.preventDefault()
    if (current) current.click()
    else acceptTags()
  } else if (key==='Backspace' && !$('tagInput').value && !event.repeat) {
    $('entry').querySelector('button:last-of-type:not(:disabled)')?.click()
  }
}
function renderTags() {
  const input = $('tagInput')
  for (const el of $('entry').querySelectorAll(':scope > :not(input)')) el.remove()
  for (const item of selectedTags) {
    const chip = button('',()=>{
      selectedTags = selectedTags.filter(tag=>tag!==item)
      renderTags()
      remember()
      input.focus()
    })
    chip.disabled = !!item.locked
    chip.classList.toggle('locked',chip.disabled)
    chip.setAttribute('aria-label',item.locked?item.name+'，已关联':'移除标签 '+item.name)
    chip.title = item.name+(item.locked?' · 已关联':item.missing?' · 已失效':!item.id?' · 新建':'')
    chip.append(element('span','#'+item.name+(item.missing?' · 已失效':'')),icon(item.locked?'LockKeyhole':'X'))
    $('entry').insertBefore(chip,input)
  }
  suggest()
}
function acceptTags(value=$('tagInput').value) {
  const names = splitTags(value)
  if (names.some(tag=>Array.from(tag).length>40)) {
    feedback('每个标签最多 40 个字。','error','tagInput')
    return false
  }
  for (const name of names) {
    if (!selectedTags.some(item=>key(item.name)===key(name)))
      selectedTags.push(tags.find(tag=>key(tag.name)===key(name)) ?? {name})
  }
  $('tagInput').value = ''
  renderTags()
  remember()
  $('tagInput').focus()
  $('tagInput').scrollIntoView({block:'nearest'})
  return true
}
$('tagInput').oninput = suggest
$('entry').onclick = event=>{ if (event.target===$('entry')) $('tagInput').focus() }
$('tagInput').onpaste = event=>{
  if (composing) return
  const input = $('tagInput')
  const paste = event.clipboardData.getData('text/plain')
  if (!/[,，;；、\n\r\t]/.test(paste)) return
  event.preventDefault()
  const value = input.value.slice(0,input.selectionStart)+paste+input.value.slice(input.selectionEnd)
  if (!acceptTags(value)) {
    input.value = value.replace(/\r?\n/g,'，')
    suggest()
    remember({keepError:true})
  }
}

function fillChoices(value) {
  const {choices,lookup} = state
  function options(list,locked,ids,previous) {
    const items = (list || []).map(item=>({...item,locked:!!locked?.includes(item.id)}))
    for (const id of ids ?? []) if (!items.some(x=>x.id===id))
      items.push({id,name:previous?.find(x=>x.id===id)?.name || '原归属',missing:true})
    return items
  }
  collections = []
  $('groups').replaceChildren()
  for (const item of options(choices?.collections,expectedId && lookup?.groups,value.collectionIds,draft?.groups))
    addGroup(item,!!value.collectionIds?.includes(item.id))
  for (const name of value.newCollections ?? [])
    addGroup({name,missing:collections.some(x=>key(x.name)===key(name))},true)
  $('filter').value = ''
  filterGroups()
  tags = options(choices?.tags,expectedId && lookup?.tags,value.tagIds,draft?.tags)
  selectedTags = tags.filter(tag=>tag.locked || value.tagIds?.includes(tag.id))
  for (const name of Array.isArray(value.newTags)?value.newTags:[])
    selectedTags.push({name,missing:tags.some(x=>key(x.name)===key(name))})
  tags = tags.filter(x=>!x.missing)
  $('tagInput').value = draft?.tagInput ?? (typeof value.newTags==='string'?value.newTags:'')
  renderTags()
  $('inbox').disabled = !!(expectedId && lookup?.inbox)
  $('inbox').checked = $('inbox').disabled || !!value.inbox
}

// Draw only a local, host-validated PNG. No external image URLs or relaxed CSP.
let imageVersion = 0
function clearSite() {
  const site = $('site')
  site.replaceChildren()
  delete site.dataset.contrastDark
  delete site.dataset.contrastLight
  site.style.removeProperty('--icon-w')
  site.style.removeProperty('--icon-h')
}
function fallback() {
  if (!url || $('site').querySelector('canvas')) return
  const title = editing && !expectedId?$('title').value:$('name').textContent
  monogram($('site'),url,title)
}
function monogram(target,url,title) {
  const address = new URL(url)
  let color = 0
  for (const char of address.origin) color = (color*31+char.charCodeAt(0))>>>0
  target.dataset.color = color%6
  target.textContent = Array.from(title.trim() || address.hostname)[0].toUpperCase()
}
// Keep in sync with packages/ui/siteContrast.ts. The unpacked MV3 popup has no build step.
function linear(channel) {
  const n = channel/255
  return n<=.04045 ? n/12.92 : ((n+.055)/1.055)**2.4
}
function contrast(canvas) {
  const w = Math.min(canvas.width,64), h = Math.min(canvas.height,64)
  let sample = canvas
  if (canvas.width>w || canvas.height>h) {
    sample = element('canvas')
    sample.width = w
    sample.height = h
    sample.getContext('2d').drawImage(canvas,0,0,w,h)
  }
  const pixels = sample.getContext('2d').getImageData(0,0,w,h).data
  let total = 0, coverage = 0
  for (let i=0;i<pixels.length;i+=4) {
    const alpha = pixels[i+3]/255
    if (!alpha) continue
    total += alpha*(.2126*linear(pixels[i])+.7152*linear(pixels[i+1])+.0722*linear(pixels[i+2]))
    coverage += alpha
  }
  const sparse = coverage/(w*h)<.6
  const luma = coverage ? total/coverage : .5
  return {dark:luma<(sparse ? .14 : .10),light:luma>(sparse ? .68 : .76)}
}
async function paint(data,version) {
  if (!data?.startsWith('data:image/png;base64,')) return false
  const bytes = Uint8Array.from(atob(data.slice(22)),c=>c.charCodeAt(0))
  const bitmap = await createImageBitmap(new Blob([bytes],{type:'image/png'}))
  try {
    if (version!==imageVersion) return false
    const canvas = element('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d').drawImage(bitmap,0,0)
    const site = $('site')
    const {dark,light} = contrast(canvas)
    delete site.dataset.color
    site.dataset.contrastDark = String(dark)
    site.dataset.contrastLight = String(light)
    site.style.setProperty('--icon-w',bitmap.width+'px')
    site.style.setProperty('--icon-h',bitmap.height+'px')
    site.replaceChildren(canvas)
    text('iconLabel','更新图标')
    $('getIcon').dataset.state = 'refresh'
    return true
  } finally { bitmap.close() }
}
$('getIcon').onclick = async()=>{
  if (busy || $('getIcon').disabled) return
  const version = ++imageVersion
  const request = {url,libraryId:state.libraryId}
  $('getIcon').disabled = true
  $('save').disabled = true
  $('getIcon').dataset.state = 'busy'
  text('iconLabel','获取中…')
  text('iconError','')
  try {
    const result = await send({...request,type:'icon'})
    if (version!==imageVersion) return
    if (result.url!==url || !result.ticket) throw Error()
    const confirmed = await send({...request,type:'confirm-icon',ticket:result.ticket})
    if (version!==imageVersion) return
    if (confirmed.url!==url || !await paint(confirmed.dataUrl,version)) throw Error()
    state.lookup.icon = confirmed.dataUrl
    $('getIcon').dataset.state = 'updated'
    text('iconLabel','已更新')
    setTimeout(()=>{
      if (version!==imageVersion) return
      $('getIcon').dataset.state = 'refresh'
      text('iconLabel','更新图标')
    },1200)
  } catch {
    if (version!==imageVersion) return
    text('iconLabel','重试')
    $('getIcon').dataset.state = $('site').querySelector('canvas')?'refresh':''
    text('iconError','获取失败，已保留原图标。')
  } finally {
    if (version===imageVersion) {
      $('getIcon').disabled = false
      updateCounts()
    }
  }
}
function identity(name,address,fetchable=false) {
  show('identity')
  // Display only complete UTF-8 Han characters in the suffix, never URL delimiters.
  const prefix = /^https?:\/\/[^/?#]*/i.exec(address)?.[0] ?? ''
  const suffix = address.slice(prefix.length)
  const readable = suffix.replace(/%(?:e[3-9f]|f0%[ab][\da-f])(?:%[89ab][\da-f]){2}/gi,bytes=>{
    const char = decodeURIComponent(bytes)
    return /\p{Unified_Ideograph}/u.test(char) ? char : bytes
  })
  if (!fetchable && readable!==suffix && active?.versions?.title===1 && active.versions.url===1) {
    const stem = new URL(address).hostname + (suffix.startsWith('/') ? '' : '/')
    if (name===stem+suffix) name=stem+readable
  }
  text('name',name)
  text('address',(fetchable?prefix:prefix.replace(/^https:\/\//i,''))+readable)
  $('address').title = address
  $('getIcon').hidden = !fetchable
  $('getIcon').dataset.state = ''
  $('getIcon').disabled = !!(state.offline || !state.libraryId)
  text('iconLabel','获取图标')
  clearSite()
  fallback()
  paint(state.lookup?.icon,imageVersion).catch(()=>{})
}

function confirmAction(origin,label,explanation,action) {
  const dialog = $('confirm')
  if (menu.matches(':popover-open')) {
    menu.hidePopover()
    origin.focus()
  }
  text('question',label+'？')
  text('effect',explanation)
  $('keep').hidden = label==='放弃本页草稿'
  text('confirmDiscard',label.replace('本页',''))
  dialog.onclose = ()=>{ if (dialog.returnValue==='yes') perform(action) }
  dialog.returnValue = ''
  dialog.showModal()
  $('dismiss').focus()
}
$('dismiss').onclick = $('keep').onclick = ()=>$('confirm').close()
$('confirmDiscard').onclick = ()=>$('confirm').close('yes')

function bodyText(entry) {
  return [entry.title,entry.url,entry.description,entry.note,entry.sourceName,entry.sourceUrl,
    ...[entry.collectionNames,entry.newCollections,entry.tagNames,entry.newTags].map(names=>Array.isArray(names)?names.join('、'):names),
    entry.inbox && '加入收集箱'].filter(Boolean).join('\n')
}
function promise(entry) {
  if (entry.retained) return entry.message || '有离线输入待处理'
  if (entry.blocked) return entry.message || '同步受阻，请核对原归属。'
  if (entry.unknown) return '写入结果待核对'
  return entry.message || '已暂存，等待同步'
}
function pills(box,inbox,groups,labels) {
  box.replaceChildren()
  function pill(mark,label) {
    const span = element('span')
    span.append(mark,element('span',label))
    box.append(span)
  }
  if (inbox) pill(icon('Inbox'),'收集箱')
  for (const group of groups) pill(groupIcon(group),group.name)
  for (const name of labels) pill(element('i','#'),name)
}
function record(box,entry) {
  box.replaceChildren()
  const title = entry.title || (validUrl(entry.url)?new URL(entry.url).hostname:'')
  if (!entry.retained && validUrl(entry.url)) {
    const head = element('div')
    head.className = 'record-head'
    const badge = element('span')
    badge.className = 'site'
    badge.setAttribute('aria-hidden','true')
    monogram(badge,entry.url,title)
    const copy = element('div')
    copy.append(element('strong',title),element('small',entry.url.replace(/^https:\/\//i,'')))
    head.append(badge,copy)
    box.append(head)
  } else box.append(element('strong',title),element('small',entry.url))
  const groups = (entry.collectionNames ?? []).map((name,index)=>{
    const id = entry.collectionIds?.[index]
    const item = entry.libraryId===state.libraryId && state.choices?.collections?.find(x=>x.id===id)
    return item || {name}
  })
  for (const name of entry.newCollections ?? []) groups.push({name})
  const extra = Array.isArray(entry.newTags)?entry.newTags:splitTags(entry.newTags || '')
  const badges = element('div')
  badges.className = 'pills'
  pills(badges,entry.inbox,groups,[...entry.tagNames ?? [],...extra])
  box.append(badges)
  if (entry.description) box.append(element('p',entry.description))
  if (entry.note) box.append(element('p',entry.note))
  if (entry.sourceName) box.append(element('small','发现来源　'+entry.sourceName))
  if (entry.sourceUrl) box.append(element('small',(entry.sourceName?'':'发现来源　')+entry.sourceUrl))
}
function pendingRow(entry) {
  const li = element('li')
  const body = element('div')
  body.className = 'record'
  record(body,entry)
  const copyable = entry.retained || entry.blocked && !entry.invalid && validUrl(entry.url)
  if (copyable) {
    const notice = element('p',promise(entry)+(entry.retained?' · 已保留原收藏':''))
    notice.className = 'warning'
    notice.prepend(icon('Clock'))
    li.append(notice)
  }
  li.append(body)
  const tools = element('div')
  tools.className = 'tools'
  const status = promise(entry)
  const result = element('small',copyable?'':status==='已暂存，等待同步'?'等待同步':status)
  result.setAttribute('role','status')
  tools.append(result)
  if (copyable) addCopy(li,tools,result,bodyText(entry))
  const label = entry.retained?'放弃离线输入':'移出待同步'
  const explanation = entry.retained?'仅放弃本次未处理的输入，已存收藏保持不变。':
    '停止后续重试，不会撤销已写入的收藏。未核对的操作可能已经写入。'
  const discard = button(label,()=>confirmAction(discard,label,explanation,async()=>{
    const response = await send({type:'discard',op:entry.op})
    await refresh(false,response.message,true)
  }))
  discard.dataset.action = 'discard'
  tools.append(discard)
  li.append(tools)
  return li
}
function addCopy(li,tools,result,original) {
  const input = element('textarea')
  input.readOnly = true
  input.hidden = true
  input.value = original
  input.setAttribute('aria-label','离线输入')
  li.append(input)
  const copy = button('复制离线输入',async()=>{
    try {
      await navigator.clipboard.writeText(original)
      result.textContent = '已复制'
      input.hidden = true
    } catch {
      input.hidden = false
      input.focus()
      input.select()
      result.textContent = '复制失败，请手动选择文字。'
    }
  })
  copy.dataset.action = 'copy'
  tools.append(copy)
}
function showQueue(notice) {
  reset('待同步',true)
  const {pending,review,origin,libraryId,unauthorized} = state
  show('pending','queueCount')
  text('queueCount','（'+pending.length+' 项）')
  text('lastLink','')
  text('review',review && !unauthorized?'新配对目标\n'+origin+'\n资源库 '+(libraryId || '尚未核对'):'')
  $('queue').replaceChildren(...pending.map(pendingRow))
  const retryable = pending.some(item=>!item.blocked && !item.retained)
  text('retry',pending.every(item=>item.unknown)?'核对结果':'重试同步')
  const action = unauthorized?'toPair':review?'confirmSync':'retry'
  $('confirmSync').disabled = !libraryId
  actions(retryable || unauthorized?action:'')
  const message = notice || (pending.length>1 && !review && !unauthorized && !state.offline ? state.message : '')
  feedback(message || '',message && message===state.message && pending.length?'warning':'')
  if (keyboard) focus($('back'))
}

function reset(heading,back=false) {
  imageVersion++
  clearSite()
  editing = false
  text('heading',heading)
  text('iconError','')
  feedback('')
  $('back').hidden = !back
  $('logo').toggleAttribute('hidden',back)
  $('menuToggle').hidden = heading==='待同步'
  $('queueCount').hidden = true
  $('waitingCount').hidden = back && heading==='待同步' || state.unauthorized || !state.pending.length ||
    state.pending.some(entry=>entry.url===url)
  text('waitingLabel',state.pending.length+' 项待同步')
  $('identity').classList.remove('append')
  $('viewQueue').classList.remove('primary')
  $('cancel').hidden = !!state.unauthorized
  $('cancel').disabled = !draft
  $('offline').hidden = !state.offline || back
  for (const id of ['capture','identity','saved','pair','pending','waiting','restricted']) $(id).hidden = true
  main.scrollTop = 0
  main.classList.remove('summary')
  $('actions').hidden = true
}
function displaySaved() {
  const {lookup,choices} = state
  show('saved')
  identity(active.title,active.url)
  $('title').readOnly = true
  $('title').value = active.title
  pills($('pills'),lookup.inbox,
    (choices?.collections ?? []).filter(item=>lookup.groups?.includes(item.id)),
    (choices?.tags ?? []).filter(item=>lookup.tags?.includes(item.id)).map(item=>item.name))
  text('memo',active.note)
  const source = active.sourceName || active.sourceUrl
  text('source',source?'发现来源　'+source:'')
}
function summary(notice='') {
  reset('已收藏')
  displaySaved()
  feedback(notice || '已收藏',!notice || notice==='已收藏'?'sr-only':state.pending.length?'warning':'')
  actions('details','append')
  if (keyboard) focus($('details'))
}
function edit(append=false) {
  expectedId = append ? active.id : undefined
  reset(append?'追加归属':'收藏当前页',append)
  editing = true
  show('capture')
  actions('inboxLabel','save')
  const value = draft?.value ?? {}
  $('titleLabel').hidden = $('notes').hidden = $('sources').hidden = append
  $('title').readOnly = append
  for (const id of fields) $(id).value = append?active[id] ?? '':value[id] ?? (id==='title'?tab.title ?? '':'')
  identity(append?active.title:new URL(url).hostname,append?active.url:url,!append)
  fillChoices(value)
  for (const panel of panels) panel.open = false
  text('save',saveLabel())
  $('identity').classList.toggle('append',append)
  if (append) text('address','仅追加归属，已有内容保留。')
  else if (active) feedback('此网址已收藏。提交仅追加归属，正文差异会保留待处理。','warning')
  else feedback('可以收藏到本机资源库','sr-only')
  updateCounts()
  focus(append?$('collections').querySelector('summary'):$('title'))
}

function render(notice='',resume=true) {
  const {lookup,offline,pending,review,unauthorized,origin,message} = state
  reset('收藏当前页')
  show('queueToggle')
  $('disconnect').hidden = !!unauthorized
  $('library').hidden = !!(unauthorized || offline || !origin)
  serviceLink('library',origin,'')
  text('queueLabel',pending.length)
  linkNotice(state.lastLink?.message)
  state.lastLink = undefined
  if (unauthorized) {
    text('heading','连接 Foltide')
    pairInputs()
    show('pair')
    actions('connect',pending.length?'viewQueue':'')
    feedback(notice || message || '连接本机资源库',message?'error':notice?'warning':'sr-only')
    focus($('code'))
    return
  }
  if (!url) {
    feedback('此页面无法收藏，请打开普通 HTTP(S) 网页。','sr-only')
    $('offline').hidden = true
    show('restricted')
    actions()
    return
  }
  active = lookup?.state==='active'?lookup.item:null
  const queued = pending.find(entry=>entry.url===url)
  // The URL alone cannot identify the resource in a retained receipt.
  const original = queued?.retained && !offline && queued.libraryId && queued.libraryId===state.libraryId &&
    queued.retainedId && queued.retainedId===active?.id
  serviceLink('details',active && (!queued || original) && origin,'#view=library&item='+encodeURIComponent(active?.id))
  if (queued) {
    $('offline').hidden = true
    show('waiting')
    text('promise',promise(queued)+(!queued.retained?'':original?' · 原收藏未被覆盖':' · 请核对原资源库和收藏。'))
    $('promise').prepend(icon('Clock'))
    if (original) {
      $('queuedText').replaceChildren()
      displaySaved()
    } else record($('queuedText'),queued)
    $('viewQueue').classList.toggle('primary',!!queued.retained)
    if (pending.length>1 && message && !offline && !notice) feedback(message,'warning')
    else feedback(notice || promise(queued),'sr-only')
    text('retryPage',queued.unknown?'核对结果':'重试同步')
    actions('viewQueue',original?'details':
      queued.blocked || queued.retained?'':review?'reviewPair':'retryPage')
    focus($('viewQueue'))
    return
  }
  if (lookup?.state==='deleted' || lookup?.state==='blocked') {
    feedback(lookup.state==='deleted'?'该资源已在回收站。':
      message || '无法核对原收藏，请到资源库查看。','warning')
    if (lookup.state==='deleted' && lookup.item) identity(lookup.item.title,lookup.item.url)
    serviceLink('toBin',origin,'#view=bin')
    if (lookup.state==='deleted') actions('toBin')
    else actions()
    return
  }
  const value = draft?.value
  const hasIds = value?.expectedId || value?.collectionIds?.length || value?.tagIds?.length
  const changedLibrary = draft?.libraryId ? draft.libraryId!==state.libraryId : hasIds
  if (changedLibrary || value?.expectedId && value.expectedId!==active?.id) {
    feedback('原资源库或收藏已变化，未套用本页草稿。请核对原目标，或在更多操作中放弃草稿。','warning')
    show('waiting')
    text('promise','')
    record($('queuedText'),{...value,url,libraryId:draft.libraryId,collectionNames:draft.groups?.map(x=>x.name),tagNames:draft.tags?.map(x=>x.name)})
    actions()
    return
  }
  if (active && (!draft || value.expectedId && !resume)) summary(notice || message)
  else {
    // A new draft may now have an occupied address. Keep the body until
    // submission resolves the differences or the user explicitly discards it.
    edit(!!value?.expectedId)
    if (notice || message && !offline) feedback(notice || message,!notice && pending.length?'warning':'')
    else if (draft && !$('feedback').matches('.warning,.error')) feedback('已恢复本页草稿')
  }
  if (review) {
    feedback('有待同步项，请先核对新配对目标。','warning')
  }
}

// The worker owns delivery. Only another read can resolve the handoff.
function requestReadback(message='未能读取收藏结果，请核对。') {
  reset('收藏当前页')
  $('menuToggle').hidden = $('waitingCount').hidden = true
  $('details').removeAttribute('href')
  feedback(message,'warning')
  text('retryPage','核对结果')
  actions('retryPage')
  focus($('retryPage'))
}
async function refresh(retry,notice='',queue=false) {
  await writing
  const next = await send({type:'inspect',url,retry,libraryId:state?.libraryId})
  if (handedOff && !next.unauthorized) {
    const {libraryId,itemId,op} = handedOff
    const queued = next.pending.find(entry=>entry.url===url)
    // A matching queued operation has its own status and retained-input
    // checks. Otherwise never substitute a same-address item for a receipt.
    if (queued && op && queued.op!==op) return requestReadback()
    if (!queued) {
      if (next.offline || !next.lookup || !libraryId || !next.libraryId) return requestReadback()
      if (libraryId!==next.libraryId || itemId && next.lookup.item?.id!==itemId)
        return requestReadback('原资源库或收藏已变化，请核对原目标。')
      if (next.lookup.state==='none') return requestReadback()
    }
  }
  document.documentElement.dataset.theme = next.theme || next.choices?.theme || 'system'
  const stored = (await session.get([draftKey,'address']))
  draft = stored[draftKey]
  if (draft && !(draft.until>Date.now())) {
    draft = null
    await session.remove(draftKey)
  }
  if (next.unauthorized) $('origin').value = stored.address || next.origin || $('origin').defaultValue
  state = next
  render(notice)
  if (queue) showQueue(notice || next.message)
  handedOff = undefined
}
function saveLabel() {
  return state.offline?'暂存':expectedId?'确认追加':'收藏'
}
$('capture').oninput = event=>{ if (event.target!==$('filter')) remember() }
$('inbox').oninput = ()=>remember()
$('capture').onsubmit = event=>{
  event.preventDefault()
  if (!editing || busy || composing || $('save').disabled) return
  if ($('tagInput').value && !acceptTags()) {
    for (const panel of panels) panel.open = panel===$('tags')
    $('tagInput').focus()
    return
  }
  if ($('save').disabled) return
  const input = {...values(),url}
  if (input.sourceUrl) {
    if (!validUrl(input.sourceUrl)) {
      for (const panel of panels) panel.open = panel===$('sources')
      feedback('请填写有效的来源网址。','error','sourceUrl')
      $('sourceUrl').focus()
      return
    }
  }
  perform(async()=>{
    const save = $('save')
    let label = saveLabel()
    save.setAttribute('aria-busy','true')
    save.disabled = true
    text('save',state.offline?'正在暂存…':'正在保存…')
    save.prepend(icon('LoaderCircle'))
    try {
      await writing
      const result = await send({type:'submit',input,libraryId:state.libraryId,draftId:draft?.draftId})
      if (result.saved || result.pending || result.op || result.unauthorized) {
        if (result.saved || result.pending || result.op)
          handedOff = {libraryId:state.libraryId,itemId:input.expectedId ?? result.lookup?.item?.id,op:result.op}
        await refresh(false,result.message)
      } else {
        feedback(result.message || '未保存，请重试。','error')
        label = '重试'
        focus(save)
      }
    } finally {
      save.removeAttribute('aria-busy')
      if (editing) {
        text('save',label)
        updateCounts()
      }
    }
  })
}

$('pair').oninput = ()=>{
  if ($('pair').querySelector('[aria-invalid]')) feedback('')
  pairInputs()
}
$('origin').oninvalid = event=>{
  event.preventDefault()
  feedback('请填写本机服务地址。','error','origin')
  focus($('origin'))
}
$('origin').oninput = ()=>{
  session.set({address:$('origin').value.trim()})
}
$('pair').onsubmit = event=>{
  event.preventDefault()
  if (composing) return
  perform(async()=>{
    const result = await send({type:'pair',origin:$('origin').value.trim(),code:$('code').value.trim()})
    $('code').value = ''
    pairInputs()
    if (!result.connected) {
      const field = result.field==='origin'?'origin':'code'
      feedback(result.message,'error',field)
      return focus($(field))
    }
    await session.remove('address')
    await refresh(false)
    if (state.pending.length) showQueue(state.review?'请核对新配对目标。':'')
  },$('connect'),'正在连接…')
}
const menu = $('menu')
$('refresh').autofocus = true
const menuItems = ()=>Array.from(menu.querySelectorAll('button:not(:disabled):not([hidden])'))
menu.onbeforetoggle = event=>{
  const open = event.newState==='open'
  $('menuToggle').setAttribute('aria-expanded',String(open))
}
menu.onclick = ()=>menu.hidePopover()
menu.onkeydown = event=>{
  if (composing || event.isComposing || event.keyCode===229) return
  if (event.key==='Tab') return menu.hidePopover()
  if (!event.key.startsWith('Arrow')) return
  event.preventDefault()
  const items = menuItems()
  const offset = event.key==='ArrowDown' ? 1 : items.length-1
  items[(items.indexOf(document.activeElement)+offset)%items.length].focus()
}
$('refresh').onclick = ()=>perform(()=>draftKey?refresh(false):identify(false))
$('cancel').onclick = ()=>confirmAction($('menuToggle'),'放弃本页草稿','',async()=>{
  await writing
  await session.remove(draftKey)
  window.close()
})
$('disconnect').onclick = ()=>confirmAction($('menuToggle'),'断开配对',state.pending.length?'待同步内容将保留。':'',async()=>{
  const result = await send({type:'disconnect'})
  await refresh(false,result.message)
})
$('waitingCount').onclick = $('viewQueue').onclick = $('reviewPair').onclick = $('queueToggle').onclick = ()=>showQueue()
$('retry').onclick = $('retryPage').onclick = $('confirmSync').onclick = event=>{
  const button = event.currentTarget
  const retry = handedOff?false:button===$('confirmSync')?'manual':true
  perform(async()=>{
    await refresh(retry)
    if (button!==$('retryPage') && state.pending.length)
      showQueue(state.offline?'本机服务未连接。':state.message)
  },button,button.textContent==='核对结果'?'正在核对…':'正在同步…')
}
$('toPair').onclick = ()=>render()
$('append').onclick = ()=>edit(true)
$('back').onclick = ()=>render('',false)
$('close').onclick = ()=>window.close()

let composing = false
document.addEventListener('compositionstart',()=>{ composing = true })
document.addEventListener('compositionend',()=>{ composing = false })
function collapse(panel) {
  panel.open = false
  if (panel.querySelector('[aria-invalid]')) feedback('','sr-only')
}
for (const panel of panels) {
  const trigger = panel.querySelector('summary')
  trigger.onclick = event=>{
    event.preventDefault()
    const opening = !panel.open
    if ($('tags').open && $('tagInput').value.trim() && !acceptTags()) return
    for (const other of panels) if (other.open) collapse(other)
    $('filter').value = ''
    filterGroups()
    panel.open = opening
    if (panel.open) {
      const input = panel.querySelector('input,textarea')
      input.focus({preventScroll:true})
      input.setSelectionRange(input.value.length,input.value.length)
      if (input.tagName==='TEXTAREA') input.scrollTop = input.scrollHeight
      const rect = panel.getBoundingClientRect()
      const view = main.getBoundingClientRect()
      if (rect.bottom>view.bottom) main.scrollTop += Math.min(rect.top-view.top,rect.bottom-view.bottom+6)
      input.scrollIntoView({block:'nearest'})
    } else {
      trigger.focus()
      main.scrollTop = 0
    }
  }
}
document.addEventListener('keydown',event=>{
  if (event.isComposing || composing || event.keyCode===229 || busy || $('confirm').open || $('menu').matches(':popover-open')) return
  if (event.key==='Escape') {
    const panel = event.target.closest('details[open]') || panels.findLast(x=>editing && x.open)
    if (panel || !$('back').hidden) {
      event.preventDefault()
      if (panel) {
        collapse(panel)
        panel.querySelector('summary').focus()
      } else $('back').click()
    }
    return
  }
  if (!editing) return
  if (event.key==='Enter' && event.repeat) return event.preventDefault()
  if (event.key==='Enter' && (event.ctrlKey || event.metaKey) && event.target.closest('#capture')) {
    event.preventDefault()
    return $('capture').requestSubmit()
  }
  if (event.target===$('tagInput')) return tagKey(event)
  if (event.key!=='Enter' || !event.target.matches('input:not([type=checkbox])')) return
  event.preventDefault()
  if (event.target===$('filter')) chooseGroup()
  else $('capture').requestSubmit()
})

// Give Chrome time to size the action from its content before applying a
// tighter, screen-imposed height. Only the middle pane should scroll.
function fitPopup() {
  let resize
  const measure = ()=>{
    clearTimeout(resize)
    resize = setTimeout(()=>{
      if (document.body.offsetHeight<=innerHeight+1) return
      const root = document.documentElement
      root.style.setProperty('--panel-max',innerHeight+'px')
      root.classList.toggle('compact',innerHeight<=570)
      root.classList.toggle('tight',innerHeight<=460)
      document.scrollingElement.scrollTop = 0
      if (document.activeElement.closest('main')) document.activeElement.scrollIntoView({block:'nearest'})
    },100)
  }
  new ResizeObserver(measure).observe(document.body)
  window.addEventListener('resize',measure)
}

perform(async()=>{
  if (await chrome.tabs.getCurrent()) document.documentElement.classList.add('tab')
  else fitPopup()
  await identify(true)
})
async function identify(retry) {
  ;[tab] = await chrome.tabs.query({active:true,currentWindow:true})
  if (tab && !tab.incognito && validUrl(tab.url) && !/^https:\/\/(?:chromewebstore\.google\.com\/|chrome\.google\.com\/webstore)/i.test(tab.url))
    url = tab.url
  draftKey = 'draft:'+url
  if (tab?.id) {
    await chrome.action.setBadgeText({tabId:tab.id,text:''})
    await chrome.action.setTitle({tabId:tab.id,title:'收藏到 Foltide'})
  }
  await refresh(retry)
}
