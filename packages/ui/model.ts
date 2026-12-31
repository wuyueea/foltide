import { defineMessages } from './i18n'

export const sampleGroupNames=defineMessages({
  dev:['开发工具','Developer tools'], system:['系统效率','Productivity'], design:['设计资源','Design resources'],
  ai:['AI 服务','AI services'], study:['学习资料','Study materials'], media:['影音娱乐','Entertainment'],
})
export const groupNames=sampleGroupNames('zh-CN')
export type Group = keyof typeof groupNames
export type CollectionId = string
export const groups = Object.keys(groupNames) as Group[]
export type Resource = {
  id: string
  title: string
  host: string
  summary: string
  reason?: string
  groups: CollectionId[]
  tags: string[]
  note?: string
  pinned?: boolean
  inbox?: boolean
  error?: boolean
}

export function address(host: string) {
  return /^https?:\/\//i.test(host) ? host : 'https://' + host
}
