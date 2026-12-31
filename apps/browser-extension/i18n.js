// The popup and the classic MV3 worker each have their own language context.
// Only explicit library preferences override the Chrome UI language.
globalThis.FoltideI18n=(()=>{
  const messages=new Map()
  function resolve(preference) {
    if (preference==='en' || preference==='zh-CN') return preference
    return chrome.i18n.getUILanguage().toLowerCase().startsWith('zh')?'zh-CN':'en'
  }
  let locale=resolve()
  function define(pairs) {
    for (const [key,pair] of Object.entries(pairs)) {
      if (messages.has(key) || !Array.isArray(pair) || pair.length!==2 ||
          !pair.every(value=>typeof value==='string' && value.trim()))
        throw Error('Invalid message pair: '+key)
      messages.set(key,pair)
    }
  }
  function t(key,params={}) {
    const pair=messages.get(key)
    if (!pair) throw Error('Unknown message: '+key)
    return pair[locale==='en'?1:0].replace(/\{(\w+)\}/g,
      (token,name)=>Object.hasOwn(params,name)?String(params[name]):token)
  }
  return {resolve,define,t,has:key=>messages.has(key),get locale(){return locale},
    setLocale(preference){return locale=resolve(preference)}}
})()

FoltideI18n.define({
  wActionTitle:['收藏到 Foltide','Save to Foltide'],
  wMenu:['用 Foltide 放入收集箱','Save to Foltide Inbox'],
  wConsent:['请先打开 Foltide 扩展阅读并同意隐私说明。','Open the Foltide extension to review the privacy notice and give consent first.'],
  wVault:['无法完成本地加密保护，已暂停操作。请保留此扩展及浏览器数据，稍后重试。','Local encryption failed. Operations are paused. Keep the extension and browser data intact and try again later.'],
  wInterrupted:['操作中断，请重新打开面板核对。','Operation interrupted. Reopen the popup to check the result.'],
  wOccupied:['该资源已在回收站，未自动恢复。请到资源库处理。','This resource is in Trash. Open the library to restore it.'],
  wDenied:['授权已失效，请重新配对。待同步内容已保留。','Authorization expired. Pair again. Pending items have been kept.'],
  wWaiting:['已暂存，等待同步','Saved locally, waiting to sync'],
  wUnknown:['写入结果待核对，原输入已保留。','The save result needs verification. Your input has been kept.'],
  wChanged:['资源库已更换，请核对目标库。原输入已保留。','The library has changed. Check the destination. Your input has been kept.'],
  wReview:['请核对配对目标，确认后再同步。','Confirm the paired library before syncing.'],
  wDamaged:['本地正文缺失或无法解密，已保留剩余记录并停止同步。','Local content is missing or cannot be decrypted. Sync stopped for this item. The remaining data has been kept.'],
  wInvalidRecord:['旧记录格式无效，已停止同步。','Invalid legacy record. Sync stopped for this item.'],
  wInvalidDelivery:['同步状态记录异常，已暂停自动同步。原输入已保留。','Invalid sync status. Automatic sync is paused for this item. Your input has been kept.'],
  wOrigin:['请输入完整的 http://127.0.0.1:端口 地址。','Enter the full address, including the port (http://127.0.0.1:port).'],
  wGrantFailed:['本地连接信息未保存。请在客户端核对授权并重新生成配对码。','Connection details could not be saved. Check access in Foltide and generate a new pairing code.'],
  wExpired:['配对码无效或已过期，请重新生成。','Invalid or expired code. Generate a new pairing code.'],
  wPairFailed:['配对失败，请检查服务地址和本机服务。','Pairing failed. Check the service address and make sure Foltide is running.'],
  wTag:['标签「{name}」','Tag “{name}”'],
  wCollection:['集合「{name}」','Collection “{name}”'],
  wSeparator:['、',', '],
  wMissing:['{names}已失效，原输入已保留。','No longer available: {names}. Your input has been kept.'],
  wNote:['有备注待处理','A note needs review'],
  wRetained:['有离线输入待处理','Offline input needs review'],
  wUpdated:['已更新整理，原正文已保留','Organization updated. Original content kept.'],
  wSaved:['已收藏','Saved'],
  wReplaced:['原收藏已回收或被替换，未追加归属。','The original resource was moved to Trash or replaced. No memberships were added.'],
  wAmbiguous:['多个旧收藏使用此地址，请在资源库核对。','Multiple existing resources use this URL. Check the library.'],
  wConflict:['同步受阻，请核对集合、标签和内容。原输入已保留。','Sync blocked. Check collections, tags, and content. Your input has been kept.'],
  wLegacy:['旧记录无法核对原归属，请在资源库确认。','Unable to verify the original memberships. Check the library.'],
  wPairFirst:['请先打开 Foltide 扩展配对。','Open the Foltide extension to pair first.'],
  wInvalidUrl:['未保存，请检查网址或来源，最长 2048 个字符。','Not saved. Check the URL and source URL (up to 2,048 characters each).'],
  wTooLong:['内容过长，请缩短后重试。','Content too long. Shorten it and try again.'],
  wUnverified:['尚未核对原资源库，请确认后再同步。','Confirm the original library before syncing.'],
  wStorageFailed:['未保存，本地暂存失败，请重试。','Could not save locally. Try again.'],
  wUnmatched:['无法核对原资源库，未套用原归属。','Could not verify the original library. No memberships were applied.'],
  wUnchecked:['有记录未能核对，原输入已保留。','Some items could not be verified. Your input has been kept.'],
  wSyncedCount:['已同步 {n} 项','{n} synced'],
  wBlockedCount:['{n} 项同步受阻','{n} blocked'],
  wRetainedCount:['{n} 项有离线输入待处理','{n} with offline input to review'],
  wUnknownCount:['{n} 项结果待核对','{n} awaiting verification'],
  wQueuedCount:['{n} 项等待同步','{n} waiting to sync'],
  wSummarySeparator:['，',', '],
  wSynced:['已同步','Synced'],
  wOffline:['无法核对收藏状态，可先暂存，连接后再同步。','Unable to check the library. Save locally and sync after reconnecting.'],
  wHttps:['仅支持获取 HTTPS 网站的图标。','Icons can only be fetched for HTTPS sites.'],
  wIconFailed:['未能获取图标，请重试。','Could not fetch the icon. Try again.'],
  wDisconnected:['已断开。如需撤销授权，请在资源库设置中撤销配对。','Disconnected. To revoke access, remove the pairing in library settings.'],
  wStale:['记录已变化，请重新查看。','This item has changed. Refresh to check it.'],
  wDiscarded:['已放弃离线输入，原收藏未变。','Offline input discarded. The original resource is unchanged.'],
  wRemoved:['已移出待同步，不会撤销已写入的收藏。','Removed from the sync queue. Saved resources are unchanged.'],
  wLinkSaved:['链接已放入收集箱','Link saved to Inbox'],
  wLinkPair:['请先配对 Foltide','Pair Foltide first'],
  wLinkDeleted:['链接仍在回收站','Link is still in Trash'],
  wLinkUnknown:['链接保存结果待核对','Link save needs verification'],
  wLinkRetained:['链接有离线输入待处理','Offline input for this link needs review'],
  wLinkBlocked:['链接同步受阻，请查看待同步','Link sync blocked. Check pending items.'],
  wLinkQueued:['链接已在待同步列表','Link is already queued for sync'],
  wLinkWaiting:['链接已暂存，等待同步','Link saved locally, waiting to sync'],
  wLinkReview:['链接已暂存，请核对配对目标','Link saved locally. Verify the paired library.'],
  wLinkFailed:['保存失败，请重试','Could not save the link. Try again.'],
  wLinkInvalid:['未保存，仅支持不含登录信息且不超过 2048 字符的普通网页链接。','Not saved. Use a regular web link without credentials, up to 2,048 characters.'],
})
