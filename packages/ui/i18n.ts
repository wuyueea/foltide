import { createContext, createElement, useContext, useLayoutEffect, type PropsWithChildren } from 'react'

export type Locale = 'zh-CN' | 'en'
export type LanguagePreference = 'system' | Locale

// A required [Chinese, English] pair per key keeps both dictionaries in lockstep.
export function defineMessages<K extends string>(pairs:Record<K, readonly [string,string]>) {
  function dictionary(index:0|1) {
    return Object.fromEntries((Object.keys(pairs) as K[]).map(key=>[key,pairs[key][index]])) as Record<K,string>
  }
  const messages={'zh-CN':dictionary(0),en:dictionary(1)}
  return (locale:Locale)=>messages[locale]
}

export function resolveLocale(preference?:LanguagePreference | null, languages?:readonly string[]):Locale {
  if (preference==='zh-CN' || preference==='en') return preference
  const browser=globalThis.navigator
  const candidates=languages ?? (browser?.languages?.length ? browser.languages : [browser?.language])
  const first=candidates.find(language=>language?.trim())
  return first?.trim().toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}

export function formatMessage(template:string,params:Readonly<Record<string,string | number>>) {
  return template.replace(/\{(\w+)\}/g,(token,key:string)=>Object.hasOwn(params,key) ? String(params[key]) : token)
}

export function plural(locale:Locale,count:number,singular:string,pluralForm:string) {
  return locale==='en' && Math.abs(count)!==1 ? pluralForm : singular
}

const LocaleContext=createContext<Locale | null>(null)

export function syncDocumentLanguage(locale:Locale,root:Pick<HTMLElement,'lang'> | undefined=globalThis.document?.documentElement) {
  if (root) root.lang=locale
}

export function LocaleProvider({locale,children}:PropsWithChildren<{locale:Locale}>) {
  useLayoutEffect(()=>syncDocumentLanguage(locale),[locale])
  return createElement(LocaleContext.Provider,{value:locale},children)
}

export function useLocale():Locale {
  return useContext(LocaleContext) ?? resolveLocale()
}

export const coreTerms={
  'zh-CN':{
    home:'首页', allResources:'全部资源', inbox:'收集箱', recent:'最近收藏', pinned:'已固定',
    uncategorized:'未归类', collections:'集合', tags:'标签', trash:'回收站',
  },
  en:{
    home:'Home', allResources:'All Resources', inbox:'Inbox', recent:'Recent', pinned:'Pinned',
    uncategorized:'Uncategorized', collections:'Collections', tags:'Tags', trash:'Trash',
  },
} as const

// Only these five views are reserved, regardless of the current display language.
const reservedViews=['allResources','inbox','pinned','recent','trash'] as const
const reservedNames=new Set(Object.values(coreTerms).flatMap(terms=>reservedViews.map(key=>terms[key].toLowerCase())))

export function isReservedCollectionName(name:string) {
  return reservedNames.has(name.replaceAll('\u200b','').normalize('NFKC').trim().toLowerCase())
}
