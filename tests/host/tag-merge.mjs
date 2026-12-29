import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { dev, startHost } from '../../tools/host.mjs'

const uuid = () => crypto.randomUUID()

async function connect(t, id = uuid(), create = true) {
  const host = await startHost(id, create)
  t.after(() => host.stop())
  let token = host.ticket
  async function post(path, body = {}, status = 200) {
    const response = await fetch(host.origin + '/api/' + path, {
      method: 'POST', redirect: 'error', body: JSON.stringify(body),
      headers: { Origin: host.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
    })
    assert.equal(response.status, status, path)
    const text = await response.text()
    return text ? JSON.parse(text) : undefined
  }
  token = (await post('session')).token
  return {
    ...host, id, post, list: () => post('list', { organization: true }),
    db: () => new DatabaseSync(join(dev, 'tests', id, 'library.sqlite3')),
    tag: async name => (await post('organize', { op: uuid(), kind: 'create-tag', name })).tag,
    rename: async (tag, name) => (await post('organize', {
      op: uuid(), kind: 'rename-tag', tagId: tag.id, version: tag.version, name
    })).tag,
    save: async n => (await post('save', { op: uuid(), url: 'https://merge.example/中文?q=' + n + '#节' })).item,
    async apply(kind, request) {
      const { preview } = await post('preview-' + kind, request)
      return post(kind, { ...request, op: uuid(), preview })
    }
  }
}

const targets = tags => ({ targetIds: tags.map(tag => tag.id), targetVersions: tags.map(tag => tag.version) })
const merge = (tags, keep) => ({ kind: 'merge-tags', ...targets(tags), keepId: keep.id })
const link = (tag, ...items) => ({ kind: 'tag', tagId: tag.id, resourceIds: items.map(item => item.id) })
const active = (list, tag) => list.resourceTags.filter(x => x.active && x.tagId === tag.id)
  .map(x => x.resourceId).sort()

test('C1 · 旧色和五个新增集合色均可重开，未知色仍被拒绝', async t => {
  const host = await connect(t)
  const create = color => ({ op: uuid(), kind: 'create', name: '图色 ' + color, color, icon: 'Folder' })
  const colors = ['neutral', 'pine', 'blue', 'purple', 'rose', 'amber', 'slate', 'red', 'orange', 'lime', 'teal', 'violet']
  for (const color of colors) await host.post('organize', create(color))
  await host.post('organize', create('invalid'), 400)
  const { zipBase64 } = await host.post('backup/export')
  assert.equal((await host.post('backup/preview', { zipBase64 })).counts.collections, colors.length)
  await host.stop()
  const reopened = await connect(t, host.id, false)
  assert.deepEqual((await reopened.list()).collections.map(item => item.color), colors)
})

test('合并 · 预览去重、原子写入、同号核对重放、重开与逐项恢复', async t => {
  const host = await connect(t)
  const a = await host.tag('原名'), b = await host.tag('保留'), c = await host.tag('另一个'), d = await host.tag('无关')
  const x = await host.save(1), y = await host.save(2), z = await host.save(3)
  await host.apply('organize', link(a, x, y))
  await host.apply('organize', link(b, y))
  await host.apply('organize', link(c, y, z))
  await host.apply('organize', link(d, x))
  await host.apply('organize', { kind: 'pin', resourceIds: [y.id] })
  const source = await host.rename(a, '已改名')
  const before = await host.list()
  const request = merge([source, b, c], b)
  const plan = await host.post('preview-merge-tags', request)
  assert.deepEqual(plan, {
    kind: 'merge-tags', keepId: b.id, preview: plan.preview,
    tags: [{ ...source, count: 2 }, { ...b, count: 1 }, { ...c, count: 2 }],
    relationCount: 5, resourceCount: 3, duplicateCount: 2
  })
  const command = { ...request, op: uuid(), preview: plan.preview }
  await host.post('check-merge-tags', command, 404)
  assert.deepEqual(await host.list(), before)
  const result = await host.post('merge-tags', command)
  assert.deepEqual(result, { ...plan, op: command.op, changed: 2 })
  const after = await host.list()
  assert.deepEqual(after, {
    ...before, tags: [b, d], resourceTags: [
      ...before.resourceTags.filter(x => x.tagId === b.id || x.tagId === d.id),
      ...[x.id, z.id].sort().map(resourceId => ({ resourceId, tagId: b.id, active: true, version: 1 }))
    ]
  })
  assert.deepEqual(await host.post('merge-tags', command), result)
  assert.deepEqual(await host.post('check-merge-tags', command), result)
  for (const path of ['merge-tags', 'check-merge-tags']) {
    assert.deepEqual(await host.post(path, { ...command, keepId: a.id }, 409), { state: 'mismatch' })
  }
  await host.post('organize', { op: command.op, kind: 'create-tag', name: '冲突' }, 409)
  const bin = await host.post('recycle-bin')
  assert.equal(bin.tags.length, 2)
  for (const tag of [source, c]) {
    const row = bin.tags.find(x => x.id === tag.id)
    assert.equal(row.deleteOperationId, command.op)
    assert.equal(row.resourceCount, 2)
  }
  await host.stop()
  const reopened = await connect(t, host.id, false)
  assert.deepEqual(await reopened.list(), after)
  const renamed = await reopened.rename(b, '保留改名')
  const sameName = await reopened.tag(a.name)
  const oldKeepName = await reopened.tag(b.name)
  await reopened.post('organize', { op: uuid(), kind: 'create-tag', name: source.name }, 409)
  for (const tag of [source, c]) {
    await reopened.apply('restore', { kind: 'restore', objectType: 'tag', ...targets([tag]), originalId: command.op })
  }
  const restored = await reopened.list()
  assert.deepEqual(active(restored, source), [x.id, y.id].sort())
  assert.deepEqual(active(restored, c), [y.id, z.id].sort())
  assert.deepEqual(active(restored, renamed), [x.id, y.id, z.id].sort())
  for (const newTag of [sameName, oldKeepName]) assert.deepEqual(active(restored, newTag), [])
  assert.deepEqual(await reopened.post('merge-tags', command), result)
  assert.deepEqual(await reopened.list(), restored)
  await reopened.stop()
  const verified = await connect(t, host.id, false)
  assert.deepEqual(await verified.list(), restored)
  assert.deepEqual(await verified.post('check-merge-tags', command), result)
})

test('05 · 资源在回收站时合并标签，保留标签改名后重建旧名，恢复只认原对象', async t => {
  const h = await connect(t)
  const a = await h.tag('待合并'), keep = await h.tag('保留')
  const x = await h.save(1), y = await h.save(2)
  await h.apply('organize', link(keep, x))
  await h.apply('organize', link(a, x, y))
  const deletion = await h.apply('delete', { kind: 'delete', objectType: 'resource', ...targets([x]) })
  const merged = await h.apply('merge-tags', merge([a, keep], keep))
  assert.deepEqual(merged.tags.map(tag => tag.count), [1, 0])
  const next = await h.rename(keep, '保留改名')
  const occupant = await h.tag(keep.name)
  const restore = { kind: 'restore', objectType: 'resource', ...targets([x]), originalId: deletion.op }
  const preview = await h.post('preview-restore', restore)
  assert.deepEqual(preview.missingDetails.map(detail => detail.targetId), [a.id])
  assert.deepEqual(preview.relationDetails.map(detail => detail.targetId), [keep.id])
  await h.apply('restore', { kind: 'restore', objectType: 'tag', ...targets([a]), originalId: merged.op })
  await h.post('restore', { ...restore, op: uuid(), preview: preview.preview }, 409)
  await h.apply('restore', restore)
  const state = await h.list()
  assert.deepEqual(active(state, occupant), [])
  assert.deepEqual(active(state, next), [x.id, y.id].sort())
  assert.deepEqual(active(state, a), [x.id, y.id].sort())
  await h.stop()
  assert.deepEqual(await (await connect(t, h.id, false)).list(), state)
})

test('合并 · 逆序交错、多次重新关联、空标签、手动快照与 ZIP 恢复后重开', async t => {
  const h = await connect(t)
  const a = await h.tag('甲'), b = await h.tag('乙'), c = await h.tag('丙'), d = await h.tag('空白')
  const items = [await h.save(1), await h.save(2), await h.save(3), await h.save(4)]
  const [x, y, z, w] = items.sort((l, r) => l.id < r.id ? 1 : -1)
  await h.apply('organize', link(c, x, y))
  await h.apply('organize', link(b, z))
  await h.apply('organize', link(a, w, x))
  for (const tag of [c, a, c]) {
    await h.apply('organize', { ...link(tag, x), kind: 'untag' })
    await h.apply('organize', link(tag, x))
  }
  const request = merge([d, await h.rename(c, '丙改名'), b, await h.rename(a, '甲改名')], b)
  const plan = await h.post('preview-merge-tags', request)
  const command = { ...request, op: uuid(), preview: plan.preview }
  const receipt = await h.post('merge-tags', command)
  assert.deepEqual(receipt.tags.map(tag => tag.count), [0, 2, 1, 2])
  const state = await h.list()
  assert.deepEqual(active(state, b), [w.id, z.id, y.id, x.id])
  const bin = await h.post('recycle-bin')
  const manual = await h.post('snapshots/create')
  assert.equal(manual.reason, 'manual')
  const { zipBase64, counts } = await h.post('backup/export')
  const original = await h.post('backup/preview', { zipBase64 })
  assert.deepEqual(original.counts, counts)
  await h.tag('备份之后')
  await h.post('backup/restore', { zipBase64, preview: original.preview }, 409)
  const { preview } = await h.post('backup/preview', { zipBase64 })
  await h.post('backup/restore', { zipBase64, preview })
  await h.stop()
  const opened = await connect(t, h.id, false)
  assert.deepEqual(await opened.list(), state)
  assert.deepEqual(await opened.post('recycle-bin'), bin)
  assert.deepEqual(await opened.post('check-merge-tags', command), receipt)
  await opened.apply('restore', { kind: 'restore', objectType: 'tag', ...targets([d]), originalId: command.op })
  assert.deepEqual(active(await opened.list(), d), [])
  await opened.stop()
  const db = h.db()
  try {
    const saved = JSON.parse(db.prepare('SELECT result FROM receipts WHERE op=?').get(command.op).result)
    saved.Removed[0].Version++
    db.prepare('UPDATE receipts SET result=? WHERE op=?').run(JSON.stringify(saved), command.op)
  } finally { db.close() }
  await assert.rejects(startHost(h.id, false), /本机服务未能启动/)
})

test('合并 · 不接受单项、重复项、外部保留项及过期版本或身份', async t => {
  const h = await connect(t)
  const a = await h.tag('来源'), b = await h.tag('保留'), c = await h.tag('其他')
  const request = merge([a, b], b)
  for (const bad of [merge([a], a), merge([a, a], a), merge([a, b], c),
    { ...request, targetVersions: [1] }, { ...request, targetVersions: [0, 1] },
    { ...request, preview: 'old' }, { ...request, op: uuid() }]) {
    await h.post('preview-merge-tags', bad, 400)
  }
  await h.post('merge-tags', { ...request, op: uuid() }, 400)
  const { preview } = await h.post('preview-merge-tags', request)
  const command = { ...request, preview, op: uuid() }
  for (const other of [merge([a, b], a), merge([c, b], b), merge([b, a], b)]) {
    assert.deepEqual(await h.post('merge-tags', { ...command, ...other }, 409), { state: 'stale' })
  }
  const renamed = await h.rename(a, '新名')
  const replacement = await h.tag(a.name)
  await h.post('preview-merge-tags', request, 409)
  await h.post('merge-tags', command, 409)
  await h.post('merge-tags', { ...command, ...merge([replacement, b], b) }, 409)
  const fresh = merge([renamed, b], b)
  const next = await h.post('preview-merge-tags', fresh)
  await h.apply('delete', { kind: 'delete', objectType: 'tag', ...targets([b]) })
  await h.post('merge-tags', { ...command, ...fresh, preview: next.preview }, 409)
  await h.post('check-merge-tags', command, 404)
  assert.deepEqual((await h.list()).tags, [renamed, c, replacement])
})

test('合并 · 空标签回收再恢复或撤销使参与方旧预览失效，无关标签不干扰', async t => {
  const h = await connect(t)
  const a = await h.tag('来源'), b = await h.tag('保留'), c = await h.tag('无关')
  const intent = merge([a, b], b)
  const preview = async () => (await h.post('preview-merge-tags', intent)).preview
  const roundTrip = async (tag, undo = false) => {
    const target = { objectType: 'tag', ...targets([tag]) }
    const { op } = await h.apply('delete', { ...target, kind: 'delete' })
    if (undo) await h.post('undo-delete', { ...target, op: uuid(), kind: 'undo-delete', originalId: op })
    else await h.apply('restore', { ...target, kind: 'restore', originalId: op })
  }
  for (const [tag, undo] of [[a, false], [b, false], [a, true]]) {
    const command = { ...intent, op: uuid(), preview: await preview() }
    await roundTrip(tag, undo)
    assert.deepEqual(await h.post('merge-tags', command, 409), { state: 'stale' })
    await h.post('check-merge-tags', command, 404)
    assert.notEqual(await preview(), command.preview)
    assert.deepEqual((await h.list()).tags, [a, b, c])
  }
  const fresh = { ...intent, op: uuid(), preview: await preview() }
  await roundTrip(c)
  assert.equal(await preview(), fresh.preview)
  const receipt = await h.post('merge-tags', fresh)
  await h.stop()
  const reopened = await connect(t, h.id, false)
  assert.deepEqual((await reopened.list()).tags, [b, c])
  assert.deepEqual(await reopened.post('check-merge-tags', fresh), receipt)
})

test('合并 · 关联数不变时仍核对边版本、资源身份和内容版本，重新启用已有关系', async t => {
  const h = await connect(t)
  const a = await h.tag('来源'), b = await h.tag('保留')
  const x = await h.save(1), y = await h.save(2)
  await h.apply('organize', link(a, x))
  const intent = merge([a, b], b)
  async function stale(action) {
    const { preview } = await h.post('preview-merge-tags', intent)
    const command = { ...intent, op: uuid(), preview }
    await action()
    const before = await h.list()
    assert.deepEqual(await h.post('merge-tags', command, 409), { state: 'stale' })
    await h.post('check-merge-tags', command, 404)
    assert.deepEqual(await h.list(), before)
  }
  await stale(async () => {
    await h.apply('organize', { ...link(a, x), kind: 'untag' })
    await h.apply('organize', link(a, x))
  })
  await stale(async () => {
    await h.apply('organize', { ...link(a, x), kind: 'untag' })
    await h.apply('organize', link(a, y))
  })
  await stale(async () => {
    await h.apply('organize', link(b, y))
    await h.apply('organize', { ...link(b, y), kind: 'untag' })
  })
  await stale(() => h.post('edit', { op: uuid(), id: y.id, versions: { title: 1 }, values: { title: '新标题' } }))
  await h.apply('merge-tags', intent)
  const after = await h.list()
  assert.deepEqual(after.resourceTags, [{ resourceId: y.id, tagId: b.id, active: true, version: 3 }])
  await h.stop()
  assert.deepEqual(await (await connect(t, h.id, false)).list(), after)
})

test('合并 · 在回执写入前中断，整笔关系和回收标记回滚，同号并发重试只写一次', async t => {
  const h = await connect(t)
  const a = await h.tag('来源'), b = await h.tag('保留'), c = await h.tag('来源二')
  const x = await h.save(1), y = await h.save(2)
  await h.apply('organize', link(a, x))
  await h.apply('organize', link(c, x, y))
  const intent = merge([a, b, c], b)
  const { preview } = await h.post('preview-merge-tags', intent)
  const command = { ...intent, op: uuid(), preview }
  const before = await h.list()
  const db = h.db()
  try {
    db.exec("CREATE TRIGGER fail_merge BEFORE INSERT ON receipts BEGIN SELECT RAISE(FAIL, 'injected'); END")
    await h.post('merge-tags', command, 500)
    await h.post('check-merge-tags', command, 404)
    assert.deepEqual(await h.list(), before)
    assert.deepEqual((await h.post('recycle-bin')).tags, [])
    db.exec('DROP TRIGGER fail_merge')
    const count = () => db.prepare('SELECT COUNT(*) AS n FROM receipts').get().n
    const initial = count()
    const [one, two] = await Promise.all([h.post('merge-tags', command), h.post('merge-tags', command)])
    assert.deepEqual(one, two)
    assert.equal(count(), initial + 1)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3)
    assert.deepEqual(active(await h.list(), b), [x.id, y.id].sort())
  } finally {
    db.exec('DROP TRIGGER IF EXISTS fail_merge')
    db.close()
  }
})
