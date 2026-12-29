export const groupNames = { dev: '开发工具', system: '系统效率', design: '设计资源', ai: 'AI 服务', study: '学习资料', media: '影音娱乐' }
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
