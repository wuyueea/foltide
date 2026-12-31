import type { Locale } from './i18n'
import { uiMessages } from './messages'
import { normalize } from './collectionIcons'

export const splitTags = /[,，;；、\r\n\t]+/
export const clean = (name:string)=>name.replaceAll('\u200b','').trim().replace(/^(?:[#＃]\s*)+/u,'')
export function tagError(value:string,locale:Locale='zh-CN') {
  const m = uiMessages(locale)
  const names = value.split(splitTags).map(clean).filter(Boolean)
  if (!names.length || names.some(name=>!/[^\s\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u.test(normalize(name)) ||
    /[\p{Cc}\uD800-\uDFFF]/u.test(name))) return m.invalidTag
  if (names.some(name=>Array.from(name).length>40)) return m.tagLength
}
