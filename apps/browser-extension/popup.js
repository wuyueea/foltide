// Use the same formatter, Chrome language fallback and status terms as the worker.
const {t} = FoltideI18n
FoltideI18n.define({
  back:['返回','Back'],
  library:['资源库','Library'],
  more:['更多操作','More actions'],
  closeExtension:['关闭扩展','Close extension'],
  close:['关闭','Close'],
  refresh:['刷新','Refresh'],
  pending:['待同步','Pending sync'],
  discardDraft:['放弃本页草稿','Discard page draft'],
  disconnect:['断开配对','Disconnect'],
  offline:['本机服务离线，可先暂存。','The local service is offline. You can queue this page.'],
  checkingConsent:['正在识别使用授权…','Checking consent…'],
  privacy:['查看隐私政策','View privacy policy'],
  restricted:['此页面无法收藏','Can’t collect this page'],
  openWebpage:['请打开普通 HTTP(S) 网页。','Open a regular HTTP or HTTPS page.'],
  pairSettings:['前往设置生成配对码','Generate a pairing code in Settings'],
  serviceAddress:['本机服务地址','Local service address'],
  pairCode:['一次性配对码','One-time pairing code'],
  validFor:['5 分钟内有效','Valid for 5 minutes'],
  emptyQueue:['暂无待同步项','Nothing to sync'],
  getIcon:['获取图标','Get icon'],
  httpsOnly:['仅 HTTPS 网页支持手动获取或更新图标。','You can get or update icons only on HTTPS pages.'],
  name:['名称','Name'],
  nameHint:['留空使用网站域名','Leave blank to use the domain'],
  collections:['集合','Collections'],
  searchCollections:['搜索或新建集合','Find or create a collection'],
  tags:['标签','Tags'],
  enterTags:['输入标签','Enter tags'],
  tagHint:['输入或粘贴标签','Type or paste tags'],
  suggestions:['标签候选','Tag suggestions'],
  notes:['备注','Notes'],
  noteContent:['备注内容','Notes'],
  noteHint:['记下收藏的理由…','Why save this page?'],
  source:['发现来源','Source'],
  sourceName:['来源名称','Source name'],
  sourceUrl:['来源网址','Source URL'],
  addInbox:['加入收集箱','Add to Inbox'],
  collect:['收藏','Collect'],
  connect:['连接 Foltide','Connect to Foltide'],
  details:['查看详情','View details'],
  trash:['查看回收站','View Trash'],
  append:['追加归属','Add to…'],
  viewQueue:['查看待同步','View queue'],
  retrySync:['重试同步','Retry sync'],
  reviewPair:['核对配对','Check pairing'],
  confirmSync:['确认并同步','Confirm and sync'],
  goPair:['去配对','Pair'],
  decline:['暂不使用','Not now'],
  agree:['同意并继续','Agree and continue'],
  dismiss:['关闭确认','Close confirmation'],
  cancel:['取消','Cancel'],
  consentHeading:['Foltide 如何使用你的数据','How Foltide uses your data'],
  consentPages:['收藏网页','Saving pages'],
  consentPagesBody:['点「同意并继续」后，打开弹窗会读取当前页的完整网址和标题，用于预填收藏。网址中的参数和片段可能包含敏感信息。右键收藏还会记录目标链接、来源页网址和标题。原网页脚本可能读到结果提示。扩展不读取网页正文或浏览历史库，也不在隐身模式运行。','Once you agree, opening the popup reads the full URL and title to fill in your save. Queries and fragments may be sensitive. Right-click saves also use the link target and the source page’s URL and title. Page scripts may read the brief result notice. Foltide does not read page text or browsing history or run in Incognito.'],
  consentConnection:['连接本机','Local connection'],
  consentConnectionBody:['配对后，打开弹窗就会通过未加密的 HTTP 向本机 Foltide（127.0.0.1）发送完整网址，查重并读取图标缓存。即使没点收藏，也可能自动重投待同步项。收藏时还会发送你填写的名称、备注、来源、集合、标签和收集箱选择。','Once paired, opening the popup sends the full URL over unencrypted HTTP to Foltide on this computer (127.0.0.1) to check for duplicates and cached icons. It may also retry queued items before you save. Saving sends the name, notes, source, Collections, Tags and Inbox choice.'],
  consentStorage:['本地存储','Storage on this device'],
  consentStorageBody:['扩展用配对和资源库标识核对同步目标，用操作号核对回执、防止重复写入。宿主保存扩展标识、令牌摘要与授权和使用时间。扩展在本机自动加密保存连接标识、令牌、待同步队列和投递记录。操作号等存储键、同意记录、偏好和会话缓存（含可恢复 15 分钟的普通草稿）不在加密范围内。密钥保存在同一 Chrome 配置，控制该配置的程序仍可能读取数据，密钥丢失后可能无法恢复。','Pairing and library identifiers verify where saves go. Operation IDs help check receipts and prevent duplicates. The host keeps the extension ID, token digest, authorization time and last use. Foltide encrypts stored connection details, tokens, queued saves and delivery records on this device. Storage keys such as operation IDs, consent, preferences and session data (including drafts recoverable for 15 minutes) are outside this protection. The key stays in this Chrome profile. Software controlling it may still read data. Losing the key may make recovery impossible.'],
  consentRetention:['升级与移除','Upgrades and removal'],
  consentRetentionBody:['同意后才转换同一配置、同一扩展 ID 下的旧明文记录。转换失败会暂停并保留原记录，成功也无法保证擦除旧副本。投递结清后移除队列项，受阻或未采纳的输入可能保留。断开配对会移除本地令牌并保留队列。升级或卸载前请先取回所需输入。授权须在资源库设置中另行撤销，移除扩展不会删除本机库。','Only after you agree can old plaintext records in this profile under the same extension ID be converted. Failure pauses processing and preserves originals. Old copies may remain even after success. Settled queue entries are removed. Blocked or unapplied input may remain. Disconnecting clears the local token but keeps the queue. Retrieve pending input before upgrading or uninstalling. Revoke access separately in library settings. Removing the extension leaves the library intact.'],
  consentIcons:['网站图标','Site icons'],
  consentIconsBody:['仅 HTTPS 网页可手动获取或更新图标。仅此时本机 Foltide 才会为此访问网站或图标服务，可能经系统代理或重定向。对方可见连接来源与请求资源，探测不附带原网址深层路径、查询、片段、Cookie、来源页或凭据。','Only a manual icon request for an HTTPS page contacts a site or icon provider, possibly via a proxy or redirect. Recipients see the connection source and requested resource. Probes omit the saved deep path, query, fragment, cookies, referrer and credentials.'],
  consentUse:['数据用途','Data use'],
  consentUseBody:['数据仅用于提供和改进本机收藏功能，不使用 Chrome 云同步，不出售数据，不用于广告、跟踪、画像、信用评估或贷款。下方隐私政策链接会打开 GitHub。选择「暂不使用」或关闭可稍后决定。','Data is used only to provide and improve local saving features. No Chrome Sync, sales of data, advertising, tracking, profiling, credit assessments or lending. The policy link opens GitHub. Choose Not now or close this popup to decide later.'],
  reloadWorker:['无法确认扩展后台版本。若刚更新已解压版，请到扩展程序页重新加载 Foltide，不要卸载。','Couldn’t verify the extension version. If you just updated the unpacked extension, reload Foltide on the Extensions page. Don’t uninstall it.'],
  saving:['正在保存…','Saving…'],
  collectPage:['收藏当前页','Collect this page'],
  checkingPage:['正在识别当前页…','Checking this page…'],
  interrupted:['操作中断，请刷新面板核对待同步记录。','The operation was interrupted. Refresh the popup to check pending saves.'],
  draftClearFailed:['未能清除原草稿，请刷新核对。','Couldn’t clear the draft. Refresh to check.'],
  draftSaveFailed:['本次草稿无法暂存，请勿关闭面板。','Couldn’t save this draft. Keep the popup open.'],
  selectGroups:['选择集合','Choose collections'],
  addTags:['添加标签','Add tags'],
  addNote:['写备注','Add notes'],
  addSource:['添加来源','Add source'],
  stale:['部分归属已失效，请移除失效项后重新选择。','Remove any unavailable collections or tags and choose again.'],
  missing:['已失效','Unavailable'],
  toCreate:['待新建','New'],
  linked:['，已关联',', already added'],
  createGroup:['新建「{name}」','Create “{name}”'],
  reserved:['请换用 40 字以内的非系统集合名。','Use up to 40 characters and avoid reserved collection names.'],
  createTag:['添加「{name}」','Add “{name}”'],
  removeTag:['移除标签 {name}','Remove tag {name}'],
  tagLinked:[' · 已关联',' · Already added'],
  tagMissing:[' · 已失效',' · Unavailable'],
  tagNew:[' · 新建',' · New'],
  tagTooLong:['每个标签最多 40 个字。','Use up to 40 characters per tag.'],
  originalSelection:['原归属','Original selection'],
  updateIcon:['更新图标','Update icon'],
  fetching:['获取中…','Fetching…'],
  updated:['已更新','Updated'],
  retry:['重试','Retry'],
  iconError:['获取失败，已保留原图标。','Couldn’t get the icon. Kept the previous one.'],
  question:['{action}？','{action}?'],
  discard:['放弃草稿','Discard draft'],
  retained:['有离线输入待处理','Offline input needs review'],
  blocked:['同步受阻，请核对原归属。','Sync blocked. Check the original collections and tags.'],
  unknown:['写入结果待核对','Check the save result'],
  inbox:['收集箱','Inbox'],
  sourcePrefix:['发现来源　','Source: '],
  keptOriginal:[' · 已保留原收藏',' · Original save kept'],
  waiting:['等待同步','Waiting to sync'],
  discardInput:['放弃离线输入','Discard offline input'],
  removePending:['移出待同步','Remove from queue'],
  discardEffect:['仅放弃本次未处理的输入，已存收藏保持不变。','Only the unapplied input will be discarded. The saved resource will stay unchanged.'],
  removeEffect:['停止后续重试，不会撤销已写入的收藏。未核对的操作可能已经写入。','Retries will stop. Existing saves will remain. Unverified saves may have gone through.'],
  offlineInput:['离线输入','Offline input'],
  copy:['复制离线输入','Copy offline input'],
  copied:['已复制','Copied'],
  copyFailed:['复制失败，请手动选择文字。','Copy failed. Select the text manually.'],
  queueOne:['（{count} 项）',' ({count} item)'],
  queueMany:['（{count} 项）',' ({count} items)'],
  target:['新配对目标\n{origin}\n资源库 {library}','New pairing destination\n{origin}\nLibrary {library}'],
  unverified:['尚未核对','not verified'],
  checkResult:['核对结果','Check result'],
  pendingOne:['{count} 项待同步','{count} item pending sync'],
  pendingMany:['{count} 项待同步','{count} items pending sync'],
  appendHint:['仅追加归属，已有内容保留。','Add to collections, tags or Inbox. Existing content stays unchanged.'],
  alreadySaved:['此网址已收藏。提交仅追加归属，正文差异会保留待处理。','Already saved. Only collections, tags or Inbox will be added. Other changes will be kept for review.'],
  ready:['可以收藏到本机资源库','Ready to collect in your local library'],
  connectLocal:['连接本机资源库','Connect to your local library'],
  restrictedHint:['此页面无法收藏，请打开普通 HTTP(S) 网页。','Can’t collect this page. Open a regular HTTP or HTTPS page.'],
  unchanged:[' · 原收藏未被覆盖',' · Original save unchanged'],
  verifyOriginal:[' · 请核对原资源库和收藏。',' · Check the original library and resource.'],
  inTrash:['该资源已在回收站。','This resource is in Trash.'],
  cannotVerify:['无法核对原收藏，请到资源库查看。','Couldn’t verify the original save. Check the library.'],
  draftChanged:['原资源库或收藏已变化，未套用本页草稿。请核对原目标，或在更多操作中放弃草稿。','The library or resource changed. This draft wasn’t applied. Check the original destination or discard the draft under More actions.'],
  restored:['已恢复本页草稿','Draft restored'],
  reviewPending:['有待同步项，请先核对新配对目标。','Pending saves. Check the new pairing destination first.'],
  checkSave:['未能读取收藏结果，请核对。','Couldn’t read the save result. Check it again.'],
  changed:['原资源库或收藏已变化，请核对原目标。','The library or resource changed. Check the original destination.'],
  queue:['暂存','Queue'],
  confirmAdd:['确认追加','Add'],
  invalidSource:['请填写有效的来源网址。','Enter a valid source URL.'],
  queuing:['正在暂存…','Queuing…'],
  saveFailed:['未保存，请重试。','Not saved. Try again.'],
  invalidOrigin:['请填写本机服务地址。','Enter the local service address.'],
  checkTarget:['请核对新配对目标。','Check the new pairing destination.'],
  connecting:['正在连接…','Connecting…'],
  keepQueue:['待同步内容将保留。','Pending saves will stay in the queue.'],
  disconnected:['本机服务未连接。','The local service is disconnected.'],
  checking:['正在核对…','Checking…'],
  syncing:['正在同步…','Syncing…'],
  separator:['、',', '],
})

function applyLocale(locale) {
  FoltideI18n.setLocale(locale)
  document.documentElement.lang = FoltideI18n.locale
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n)
  for (const attr of ['aria-label','placeholder','title'])
    for (const el of document.querySelectorAll('[data-'+attr+']'))
      el.setAttribute(attr,t(el.getAttribute('data-'+attr)))
}
applyLocale()

const $ = id=>document.getElementById(id)
const main = document.querySelector('main')
const text = (id,value)=>{ $(id).textContent = value ?? '' }
class WorkerError extends Error {}
async function send(message) {
  const result = await chrome.runtime.sendMessage(message)
  if (result?.locale && result.locale!==FoltideI18n.locale) applyLocale(result.locale)
  if (typeof result?.error==='string' && result.error) throw new WorkerError(result.error)
  if (!result || result.error) throw Error()
  return result
}
async function requireConsent() {
  const accept = $('acceptConsent'), decline = $('declineConsent')
  decline.onclick = $('close').onclick = ()=>window.close()
  let type = 'consent'
  for (;;) {
    let error = ''
    try {
      const result = await send({type})
      if (result.accepted===true) break
      if (type==='accept-consent' || result.accepted!==false) throw Error()
    } catch (cause) {
      error = cause instanceof WorkerError ? cause.message :
        t('reloadWorker')
    }
    text('heading',t('consentHeading'))
    $('skeleton').hidden = true
    $('consent').hidden = $('consentActions').hidden = false
    accept.disabled = decline.disabled = false
    text('acceptConsent',t('agree'))
    text('formError',error)
    text('feedback','')
    if (type==='consent') $('consent').focus()
    else accept.focus()
    await new Promise(resolve=>{ accept.onclick = resolve })
    accept.onclick = null
    accept.disabled = decline.disabled = true
    text('acceptConsent',t('saving'))
    text('formError','')
    text('feedback',t('checkingConsent'))
    type = 'accept-consent'
  }
  $('consent').hidden = $('consentActions').hidden = true
  $('skeleton').hidden = false
  text('heading',t('collectPage'))
  text('feedback',t('checkingPage'))
}

// Suspend module initialization itself. Even refresh and draft handlers must
// not be installed until the worker confirms a durable consent record.
fitPopup()
for (const form of document.forms) form.onsubmit = event=>event.preventDefault()
$('pair').noValidate = true
await requireConsent()
$('pair').noValidate = false

const {session} = chrome.storage
const fields = ['title','note','sourceName','sourceUrl']
const panels = Array.from(document.querySelectorAll('#capture details'))
const buttons = Array.from($('actions').children)
const clean = name=>name.replaceAll('\u200b','').trim()
const key = name=>clean(name).normalize('NFKC').toLowerCase()
const reservedCollections = new Set(['全部资源','已固定','收集箱','最近收藏','回收站','all resources','pinned','inbox','recent','trash'])
const splitTags = text=>text.split(/[,，;；、\n\r\t]/).map(name=>clean(name).replace(/^[#＃\s]+/u,'')).filter(Boolean)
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
  delete $('feedback').dataset.stale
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
function linkNotice({message,tone}={}) {
  const notice = $('lastLink')
  text('lastLink',message)
  if (!message) return
  // Pre-localization notices have no tone. Keep their original text visible
  // without implying success when the outcome is unknown.
  const error = tone==='error'
  const waiting = !error && tone!=='success'
  notice.setAttribute('role','status')
  notice.className = error?'notice error':waiting?'warning':'notice'
  notice.prepend(icon(error?'TriangleAlert':waiting?'Clock':'CircleCheck'))
}
function focus(el) {
  if (busy) focusAfter = el
  else el.focus()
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
  catch (cause) {
    const message = cause instanceof WorkerError ? cause.message : undefined
    if (handedOff) requestReadback(message)
    else feedback(message || t('interrupted'),'error')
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
      writing = session.remove(draftKey).catch(()=>feedback(t('draftClearFailed'),'error'))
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
  writing = session.set({[draftKey]:draft}).catch(()=>feedback(t('draftSaveFailed'),'error'))
}
function updateCounts() {
  const groups = collections.filter(x=>x.selected)
  const names = list=>list.map(x=>x.name).join(t('separator'))
  const briefs = [
    ['groupCount',names(groups),t('selectGroups')],['tagCount',selectedTags.map(x=>'#'+x.name).join('  ') || $('tagInput').value,t('addTags')],
    ['noteBrief',$('note').value,t('addNote')],['sourceBrief',$('sourceName').value || $('sourceUrl').value,t('addSource')],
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
  if (stale) {
    feedback(t('stale'),'error')
    $('feedback').dataset.stale = 'true'
  } else if ($('feedback').dataset.stale) feedback('')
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
  const hint = group.missing?t('missing'):!group.id?t('toCreate'):''
  if (hint) row.append(element('small',hint))
  const indicator = icon(group.locked?'LockKeyhole':'Check')
  indicator.classList.add('indicator')
  if (group.locked) row.setAttribute('aria-label',group.name+t('linked'))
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
  text('createLabel',t('createGroup',{name:clean($('filter').value)}))
  return match
}
function chooseGroup() {
  const name = clean($('filter').value)
  const match = filterGroups()
  if (match) return toggleGroup(match)
  if (!name) return collections[0]?.row.click()
  if (Array.from(name).length>40 || reservedCollections.has(key(name).trim())) {
    feedback(t('reserved'),'error','filter')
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
    const create = button(t('createTag',{name:splitTags($('tagInput').value)[0]}),()=>acceptTags())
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
    chip.setAttribute('aria-label',item.locked?item.name+t('linked'):t('removeTag',{name:item.name}))
    chip.title = item.name+(item.locked?t('tagLinked'):item.missing?t('tagMissing'):!item.id?t('tagNew'):'')
    chip.append(element('span','#'+item.name+(item.missing?t('tagMissing'):'')),icon(item.locked?'LockKeyhole':'X'))
    $('entry').insertBefore(chip,input)
  }
  suggest()
}
function acceptTags(value=$('tagInput').value) {
  const names = splitTags(value)
  if (names.some(tag=>Array.from(tag).length>40)) {
    feedback(t('tagTooLong'),'error','tagInput')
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
      items.push({id,name:previous?.find(x=>x.id===id)?.name || t('originalSelection'),missing:true})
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
  delete site.dataset.fullBleed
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
function analyzePixels(pixels,w,h,width,height) {
  const side=Math.max(1,Math.floor(Math.min(w,h)/8))
  const corners=[0,0,0,0]
  let total=0, coverage=0, edge=0, edgeCount=0, tips=true
  for (let i=0;i<pixels.length;i+=4) {
    const alpha=pixels[i+3]/255
    const x=i/4%w, y=Math.floor(i/4/w)
    const dx=Math.min(x,w-1-x), dy=Math.min(y,h-1-y)
    if (!dx || !dy) { edge+=alpha; edgeCount++ }
    if (!dx && !dy && alpha<.9) tips=false
    if (x<side && y<side) corners[0]+=alpha
    if (x>=w-side && y<side) corners[1]+=alpha
    if (x<side && y>=h-side) corners[2]+=alpha
    if (x>=w-side && y>=h-side) corners[3]+=alpha
    if (!alpha) continue
    total+=alpha*(.2126*linear(pixels[i])+.7152*linear(pixels[i+1])+.0722*linear(pixels[i+2]))
    coverage+=alpha
  }
  // Sparse strokes need a little more contrast than a filled tile.
  const sparse=coverage/(w*h)<.6
  const luma=coverage ? total/coverage : .5
  // An opaque center alone would also catch circles and rounded badges.
  const fullBleed=tips && coverage>=.90*w*h && edge>=.95*edgeCount &&
    corners.every(sum=>sum>=.95*side*side)
  return {width,height,dark:luma<(sparse ? .14 : .10),light:luma>(sparse ? .68 : .76),fullBleed}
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
  return analyzePixels(pixels,w,h,canvas.width,canvas.height)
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
    const {dark,light,fullBleed} = contrast(canvas)
    delete site.dataset.color
    site.dataset.contrastDark = String(dark)
    site.dataset.contrastLight = String(light)
    site.dataset.fullBleed = String(fullBleed)
    site.style.setProperty('--icon-w',bitmap.width+'px')
    site.style.setProperty('--icon-h',bitmap.height+'px')
    site.replaceChildren(canvas)
    text('iconLabel',t('updateIcon'))
    $('getIcon').dataset.state = 'refresh'
    return true
  } finally { bitmap.close() }
}
$('getIcon').onclick = async()=>{
  if (busy || $('getIcon').disabled || !/^https:\/\//i.test(url)) return
  const version = ++imageVersion
  const request = {url,libraryId:state.libraryId}
  $('getIcon').disabled = true
  $('save').disabled = true
  $('getIcon').dataset.state = 'busy'
  text('iconLabel',t('fetching'))
  text('iconError','')
  try {
    const result = await send({...request,type:'icon'})
    if (version!==imageVersion) return
    if (result.unauthorized) return await perform(()=>refresh(false,result))
    if (result.url!==url || !result.ticket) throw Error()
    const confirmed = await send({...request,type:'confirm-icon',ticket:result.ticket})
    if (version!==imageVersion) return
    if (confirmed.unauthorized) return await perform(()=>refresh(false,confirmed))
    if (confirmed.url!==url || !await paint(confirmed.dataUrl,version)) throw Error()
    state.lookup.icon = confirmed.dataUrl
    $('getIcon').dataset.state = 'updated'
    text('iconLabel',t('updated'))
    setTimeout(()=>{
      if (version!==imageVersion) return
      $('getIcon').dataset.state = 'refresh'
      text('iconLabel',t('updateIcon'))
    },1200)
  } catch (cause) {
    if (version!==imageVersion) return
    text('iconLabel',t('retry'))
    $('getIcon').dataset.state = $('site').querySelector('canvas')?'refresh':''
    text('iconError',cause instanceof WorkerError ? cause.message : t('iconError'))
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
  const http = fetchable && !/^https:\/\//i.test(address)
  $('getIcon').disabled = http || !!(state.offline || !state.libraryId)
  $('iconHint').hidden = !http
  if (http) $('getIcon').setAttribute('aria-describedby','iconHint')
  else $('getIcon').removeAttribute('aria-describedby')
  text('iconLabel',t('getIcon'))
  clearSite()
  fallback()
  paint(state.lookup?.icon,imageVersion).catch(()=>{})
}

function confirmAction(origin,key,explanation,action) {
  const dialog = $('confirm')
  if (menu.matches(':popover-open')) {
    menu.hidePopover()
    origin.focus()
  }
  text('question',t('question',{action:t(key)}))
  text('effect',explanation)
  $('keep').hidden = key==='discardDraft'
  text('confirmDiscard',t(key==='discardDraft'?'discard':key))
  dialog.onclose = ()=>{ if (dialog.returnValue==='yes') perform(action) }
  dialog.returnValue = ''
  dialog.showModal()
  $('dismiss').focus()
}
$('dismiss').onclick = $('keep').onclick = ()=>$('confirm').close()
$('confirmDiscard').onclick = ()=>$('confirm').close('yes')

function bodyText(entry) {
  return [entry.title,entry.url,entry.description,entry.note,entry.sourceName,entry.sourceUrl,
    ...[entry.collectionNames,entry.newCollections,entry.tagNames,entry.newTags].map(names=>Array.isArray(names)?names.join(t('separator')):names),
    entry.inbox && t('addInbox')].filter(Boolean).join('\n')
}
function promise(entry) {
  if (entry.retained) return entry.message || t('retained')
  if (entry.blocked) return entry.message || t('blocked')
  if (entry.unknown) return entry.message || t('unknown')
  return entry.message || t('wWaiting')
}
function pills(box,inbox,groups,labels) {
  box.replaceChildren()
  function pill(mark,label) {
    const span = element('span')
    span.append(mark,element('span',label))
    box.append(span)
  }
  if (inbox) pill(icon('Inbox'),t('inbox'))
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
  if (entry.sourceName) box.append(element('small',t('sourcePrefix')+entry.sourceName))
  if (entry.sourceUrl) box.append(element('small',(entry.sourceName?'':t('sourcePrefix'))+entry.sourceUrl))
}
function pendingRow(entry) {
  const li = element('li')
  const body = element('div')
  body.className = 'record'
  record(body,entry)
  const copyable = entry.retained || entry.blocked && !entry.invalid && validUrl(entry.url)
  if (copyable) {
    const notice = element('p',promise(entry)+(entry.retained?t('keptOriginal'):''))
    notice.className = 'warning'
    notice.prepend(icon('Clock'))
    li.append(notice)
  }
  li.append(body)
  const tools = element('div')
  tools.className = 'tools'
  const waiting = entry.messageKey==='wWaiting'
  const result = element('small',copyable?'':waiting?t('waiting'):promise(entry))
  result.setAttribute('role','status')
  tools.append(result)
  if (copyable) addCopy(li,tools,result,bodyText(entry))
  const label = entry.retained?'discardInput':'removePending'
  const explanation = entry.retained?t('discardEffect'):
    t('removeEffect')
  const discard = button(t(label),()=>confirmAction(discard,label,explanation,async()=>{
    const response = await send({type:'discard',op:entry.op})
    await refresh(false,response,true)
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
  input.setAttribute('aria-label',t('offlineInput'))
  li.append(input)
  const copy = button(t('copy'),async()=>{
    try {
      await navigator.clipboard.writeText(original)
      result.textContent = t('copied')
      input.hidden = true
    } catch {
      input.hidden = false
      input.focus()
      input.select()
      result.textContent = t('copyFailed')
    }
  })
  copy.dataset.action = 'copy'
  tools.append(copy)
}
function retryLabel(id,check) {
  $(id).dataset.check = String(!!check)
  text(id,check?t('checkResult'):t('retrySync'))
}
function showQueue(notice='',showStatus=false) {
  reset('pending',true)
  const {pending,review,origin,libraryId,unauthorized} = state
  show('pending','queueCount')
  text('queueCount',t(pending.length===1?'queueOne':'queueMany',{count:pending.length}))
  text('lastLink','')
  text('review',review && !unauthorized?t('target',{origin,library:libraryId || t('unverified')}):'')
  $('queue').replaceChildren(...pending.map(pendingRow))
  const retryable = pending.some(item=>!item.blocked && !item.retained)
  retryLabel('retry',pending.every(item=>item.unknown))
  const action = unauthorized?'toPair':review?'confirmSync':'retry'
  $('confirmSync').disabled = !libraryId
  actions(retryable || unauthorized?action:'')
  const showSummary = showStatus || pending.length>1 && !review && !unauthorized && !state.offline
  const message = notice || (showSummary ? state.message : '')
  feedback(message || '',!notice && message && pending.length?'warning':'')
  if (keyboard) focus($('back'))
}

function reset(heading,back=false) {
  imageVersion++
  clearSite()
  editing = false
  text('heading',t(heading))
  text('iconError','')
  feedback('')
  $('back').hidden = !back
  $('logo').toggleAttribute('hidden',back)
  $('menuToggle').hidden = heading==='pending'
  $('queueCount').hidden = true
  $('waitingCount').hidden = back && heading==='pending' || state.unauthorized || !state.pending.length ||
    state.pending.some(entry=>entry.url===url)
  text('waitingLabel',t(state.pending.length===1?'pendingOne':'pendingMany',{count:state.pending.length}))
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
  text('source',source?t('sourcePrefix')+source:'')
}
function summary(notice='') {
  reset('wSaved')
  displaySaved()
  feedback(notice || t('wSaved'),!notice?'sr-only':state.pending.length?'warning':'')
  actions('details','append')
  if (keyboard) focus($('details'))
}
function edit(append=false) {
  expectedId = append ? active.id : undefined
  reset(append?'append':'collectPage',append)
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
  if (append) text('address',t('appendHint'))
  else if (active) feedback(t('alreadySaved'),'warning')
  else feedback(t('ready'),'sr-only')
  updateCounts()
  focus(append?$('collections').querySelector('summary'):$('title'))
}

function render(notice='',resume=true) {
  const {lookup,offline,pending,review,unauthorized,origin,message} = state
  reset('collectPage')
  show('queueToggle')
  $('disconnect').hidden = !!unauthorized
  $('library').hidden = !!(unauthorized || offline || !origin)
  serviceLink('library',origin,'')
  text('queueLabel',pending.length)
  linkNotice(state.lastLink)
  state.lastLink = undefined
  if (unauthorized) {
    text('heading',t('connect'))
    pairInputs()
    show('pair')
    actions('connect',pending.length?'viewQueue':'')
    feedback(notice || message || t('connectLocal'),message?'error':notice?'warning':'sr-only')
    focus($('code'))
    return
  }
  if (!url) {
    feedback(t('restrictedHint'),'sr-only')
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
    text('promise',promise(queued)+(!queued.retained?'':original?t('unchanged'):t('verifyOriginal')))
    $('promise').prepend(icon('Clock'))
    if (original) {
      $('queuedText').replaceChildren()
      displaySaved()
    } else record($('queuedText'),queued)
    $('viewQueue').classList.toggle('primary',!!queued.retained)
    if (pending.length>1 && message && !offline && !notice) feedback(message,'warning')
    else feedback(notice || promise(queued),'sr-only')
    retryLabel('retryPage',queued.unknown)
    actions('viewQueue',original?'details':
      queued.blocked || queued.retained?'':review?'reviewPair':'retryPage')
    focus($('viewQueue'))
    return
  }
  if (lookup?.state==='deleted' || lookup?.state==='blocked') {
    feedback(lookup.state==='deleted'?t('inTrash'):
      message || t('cannotVerify'),'warning')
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
    feedback(t('draftChanged'),'warning')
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
    else if (draft && !$('feedback').matches('.warning,.error')) feedback(t('restored'))
  }
  if (review) {
    feedback(t('reviewPending'),'warning')
  }
}

// The worker owns delivery. Only another read can resolve the handoff.
function requestReadback(message=t('checkSave')) {
  reset('collectPage')
  $('menuToggle').hidden = $('waitingCount').hidden = true
  $('details').removeAttribute('href')
  feedback(message,'warning')
  retryLabel('retryPage',true)
  actions('retryPage')
  focus($('retryPage'))
}
async function refresh(retry,result={},queue=false) {
  await writing
  const next = await send({type:'inspect',url,retry,libraryId:state?.libraryId})
  // Status may have changed the language since the preceding action. Use
  // the refreshed queue for parameterized notices, preserving legacy text.
  const {messageKey,op}=result
  const notice = messageKey==='wSaved' ? '' :
    messageKey==='wMissing' ? next.pending.find(item=>item.op===op)?.message ?? result.message :
    FoltideI18n.has(messageKey) ? t(messageKey) : result.message
  if (handedOff && !next.unauthorized) {
    const {libraryId,itemId,op} = handedOff
    const queued = next.pending.find(entry=>entry.url===url)
    // A matching queued operation has its own status and retained-input
    // checks. Otherwise never substitute a same-address item for a receipt.
    if (queued && op && queued.op!==op) return requestReadback()
    if (!queued) {
      if (next.offline || !next.lookup || !libraryId || !next.libraryId) return requestReadback()
      if (libraryId!==next.libraryId || itemId && next.lookup.item?.id!==itemId)
        return requestReadback(t('changed'))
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
  if (tab?.id) await chrome.action.setTitle({tabId:tab.id,title:t('wActionTitle')})
  render(notice)
  if (queue) showQueue(notice,true)
  handedOff = undefined
}
function saveLabel() {
  return state.offline?t('queue'):expectedId?t('confirmAdd'):t('collect')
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
      feedback(t('invalidSource'),'error','sourceUrl')
      $('sourceUrl').focus()
      return
    }
  }
  perform(async()=>{
    const save = $('save')
    let label = saveLabel()
    save.setAttribute('aria-busy','true')
    save.disabled = true
    text('save',state.offline?t('queuing'):t('saving'))
    save.prepend(icon('LoaderCircle'))
    try {
      await writing
      const result = await send({type:'submit',input,libraryId:state.libraryId,draftId:draft?.draftId})
      if (result.saved || result.pending || result.op || result.unauthorized) {
        if (result.saved || result.pending || result.op)
          handedOff = {libraryId:state.libraryId,itemId:input.expectedId ?? result.lookup?.item?.id,op:result.op}
        await refresh(false,result)
      } else {
        feedback(result.message || t('saveFailed'),'error')
        label = t('retry')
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
  feedback(t('invalidOrigin'),'error','origin')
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
    if (state.pending.length) showQueue(state.review?t('checkTarget'):'')
  },$('connect'),t('connecting'))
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
$('cancel').onclick = ()=>confirmAction($('menuToggle'),'discardDraft','',async()=>{
  await writing
  await session.remove(draftKey)
  window.close()
})
$('disconnect').onclick = ()=>confirmAction($('menuToggle'),'disconnect',state.pending.length?t('keepQueue'):'',async()=>{
  const result = await send({type:'disconnect'})
  await refresh(false,result)
})
$('waitingCount').onclick = $('viewQueue').onclick = $('reviewPair').onclick = $('queueToggle').onclick = ()=>showQueue()
$('retry').onclick = $('retryPage').onclick = $('confirmSync').onclick = event=>{
  const button = event.currentTarget
  const retry = handedOff?false:button===$('confirmSync')?'manual':true
  perform(async()=>{
    await refresh(retry)
    if (button!==$('retryPage') && state.pending.length)
      showQueue(state.offline?t('disconnected'):'',true)
  },button,button.dataset.check==='true'?t('checking'):t('syncing'))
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
  await identify(true)
})
async function identify(retry) {
  ;[tab] = await chrome.tabs.query({active:true,currentWindow:true})
  if (tab && !tab.incognito && validUrl(tab.url) && !/^https:\/\/(?:chromewebstore\.google\.com\/|chrome\.google\.com\/webstore)/i.test(tab.url))
    url = tab.url
  draftKey = 'draft:'+url
  if (tab?.id) {
    await chrome.action.setBadgeText({tabId:tab.id,text:''})
  }
  await refresh(retry)
}
