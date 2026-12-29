import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { dev, startHost } from '../../tools/host.mjs'

const uuid = () => crypto.randomUUID()

async function connect(t, id = uuid(), create = true) {
  const host = await startHost(id, create)
  t.after(() => host.stop())
  let token = host.ticket
  async function post(path, body = {}, status = 200, bytes = 0) {
    const json = JSON.stringify(body)
    const response = await fetch(host.origin + '/api/' + path, {
      method: 'POST', redirect: 'error',
      body: json + ' '.repeat(Math.max(0, bytes - Buffer.byteLength(json))),
      headers: {
        Origin: host.origin,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
    })
    assert.equal(response.status, status, path)
    const text = await response.text()
    return text ? JSON.parse(text) : undefined
  }
  token = (await post('session')).token
  return { ...host, id, token, post, list: () => post('list', { organization: true }) }
}

async function save(host, url = 'https://delete.example/resource') {
  return (await host.post('save', { op: uuid(), url })).item
}

test('B4-C01 · 单个资源删除预览返回稳定身份、版本前提和预览指纹', async t => {
  const host = await connect(t)
  const item = await save(host)
  const preview = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000',
    kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version],
  })
  assert.equal(preview.kind, 'delete')
  assert.equal(preview.objectType, 'resource')
  assert.deepEqual(preview.targetIds, [item.id])
  assert.deepEqual(preview.targetVersions, [item.version])
  assert.equal(preview.objects[0].id, item.id)
  assert.equal(preview.objects[0].state, 'deleted')
  assert.ok(preview.preview)
  assert.equal(preview.addressOccupied, true)
  assert.deepEqual(await host.list(), {
    tags: [], resourceTags: [], inbox: [], pins: [], items: [item], collections: [], memberships: []
  })
})

async function preview(host, item, kind = 'delete') {
  return host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind,
    objectType: 'resource', targetIds: [item.id], targetVersions: [item.version],
  })
}

test('B4-C02 · 删除提交进入回收站，原号核对和同号重放保持同一回执', async t => {
  const host = await connect(t)
  const item = await save(host)
  const plan = await preview(host, item)
  const command = {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: plan.preview,
  }
  const receipt = await host.post('delete', command)
  assert.equal(receipt.op, command.op)
  assert.equal(receipt.kind, 'delete')
  assert.equal(receipt.objects[0].id, item.id)
  assert.equal(receipt.objects[0].state, 'deleted')
  assert.deepEqual(await host.list(), {
    tags: [], resourceTags: [], inbox: [], pins: [], items: [], collections: [], memberships: []
  })
  assert.deepEqual(await host.post('check-delete', command), receipt)
  assert.deepEqual(await host.post('delete', command), receipt)
  assert.deepEqual(await host.post('delete', { ...command, targetIds: [uuid()] }, 409), { state: 'mismatch' })
  assert.deepEqual(await host.post('undo-delete', {
    ...command, kind: 'undo-delete', originalId: receipt.op, preview: undefined,
  }, 409), { state: 'mismatch' })
  assert.deepEqual(await host.post('save', { op: uuid(), url: item.url }), {
    state: 'deleted', item, changed: 0
  })
})

test('B4-C03 · 同号异载荷和过期预览均拒绝且不改变状态', async t => {
  const host = await connect(t)
  const item = await save(host)
  const plan = await preview(host, item)
  const command = {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: plan.preview,
  }
  const edited = await host.post('edit', {
    op: uuid(), id: item.id, versions: { title: 1 }, values: { title: '已变化' }
  })
  assert.equal(edited.item.version, 2)
  assert.deepEqual(await host.post('delete', command, 409), { state: 'stale' })
  assert.deepEqual(await host.post('check-delete', command, 404), undefined)
  assert.deepEqual(await host.post('delete', command, 409), { state: 'stale' })
  const fresh = await preview(host, edited.item)
  const committed = { ...command, preview: fresh.preview, targetVersions: [edited.item.version] }
  assert.deepEqual(await host.post('delete', { ...committed, targetIds: [uuid()] }, 409), { state: 'stale' })
  assert.deepEqual(await host.list(), {
    tags: [], resourceTags: [], inbox: [], pins: [], items: [edited.item], collections: [], memberships: []
  })
})

test('B4-C04 · 删除集合只停用归属而删除标签只停用标签关联', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/relations')
  const collectionCommand = { op: uuid(), kind: 'create', name: '待删除集合', icon: 'Folder', color: 'pine' }
  const { collection } = await host.post('organize', collectionCommand)
  const membershipIntent = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }
  const membershipPlan = await host.post('preview-organize', membershipIntent)
  await host.post('organize', { ...membershipIntent, op: uuid(), preview: membershipPlan.preview })
  const tagCommand = { op: uuid(), kind: 'create-tag', name: '待删除标签' }
  const { tag } = await host.post('organize', tagCommand)
  const tagIntent = { kind: 'tag', resourceIds: [item.id], tagId: tag.id }
  const tagPlan = await host.post('preview-organize', tagIntent)
  await host.post('organize', { ...tagIntent, op: uuid(), preview: tagPlan.preview })

  const collectionPreview = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'collection',
    targetIds: [collection.id], targetVersions: [collection.version],
  })
  assert.equal(collectionPreview.changes.length, 1)
  const deletedCollection = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'collection', targetIds: [collection.id],
    targetVersions: [collection.version], preview: collectionPreview.preview,
  })
  assert.equal(deletedCollection.objects[0].state, 'deleted')
  assert.equal(deletedCollection.changes[0].active, false)
  let state = await host.list()
  assert.equal(state.items.length, 1)
  assert.equal(state.collections.length, 0)
  assert.equal(state.memberships.length, 0)
  assert.equal(state.resourceTags.length, 1)

  const tagPreview = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'tag',
    targetIds: [tag.id], targetVersions: [tag.version],
  })
  const deletedTag = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'tag', targetIds: [tag.id],
    targetVersions: [tag.version], preview: tagPreview.preview,
  })
  assert.equal(deletedTag.changes[0].active, false)
  state = await host.list()
  assert.equal(state.items.length, 1)
  assert.equal(state.collections.length, 0)
  assert.equal(state.tags.length, 0)
  assert.equal(state.resourceTags.length, 0)
})

test('B4-C05 · 短时撤销按原差量恢复资源，重复撤销不产生第二份对象', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/undo')
  const plan = await preview(host, item)
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: plan.preview,
  })
  const undo = { op: uuid(), kind: 'undo-delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: deleted.op }
  const restored = await host.post('undo-delete', undo)
  assert.equal(restored.kind, 'undo-delete')
  assert.equal(restored.objects[0].state, 'active')
  assert.equal(restored.objects[0].id, item.id)
  assert.deepEqual(await host.list(), {
    tags: [], resourceTags: [], inbox: [], pins: [], items: [item], collections: [], memberships: []
  })
  assert.deepEqual(await host.post('check-delete', undo), restored)
  assert.deepEqual(await host.post('undo-delete', undo), restored)
  const second = { ...undo, op: uuid() }
  assert.deepEqual(await host.post('undo-delete', second, 409), { state: 'expired' })
})

test('B4-C06 · 恢复预览和恢复提交保留原稳定 ID，恢复结果可按原号核对', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/restore')
  const plan = await preview(host, item)
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: plan.preview,
  })
  const restorePreview = await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version], originalId: deleted.op,
  })
  assert.equal(restorePreview.kind, 'restore')
  assert.equal(restorePreview.objects[0].id, item.id)
  assert.equal(restorePreview.objects[0].state, 'active')
  assert.deepEqual(restorePreview.missingRelations, [])
  const command = {
    op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: deleted.op, preview: restorePreview.preview,
  }
  const restored = await host.post('restore', command)
  assert.equal(restored.kind, 'restore')
  assert.equal(restored.objects[0].id, item.id)
  assert.deepEqual(await host.post('check-restore', command), restored)
  assert.deepEqual(await host.list(), {
    tags: [], resourceTags: [], inbox: [], pins: [], items: [item], collections: [], memberships: []
  })
  const undoAfterRestore = {
    op: uuid(), kind: 'undo-delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: deleted.op,
  }
  assert.deepEqual(await host.post('undo-delete', undoAfterRestore, 409), { state: 'expired' })
})

test('B4-C07 · 同类批量删除只提交一个操作号并在部分失败时整体回滚', async t => {
  const host = await connect(t)
  const items = await Promise.all([0, 1, 2].map(i => save(host, `https://delete.example/batch/${i}`)))
  const command = {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource',
    targetIds: items.map(item => item.id), targetVersions: items.map(item => item.version),
  }
  const plan = await host.post('preview-delete', command)
  assert.equal(plan.objects.length, 3)
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    db.exec(`CREATE TRIGGER fail_b4_delete AFTER INSERT ON deleted_objects
      WHEN NEW.id='${items[1].id}' BEGIN SELECT RAISE(FAIL, 'injected'); END`)
    const before = await host.list()
    const failed = { ...command, op: uuid(), preview: plan.preview }
    const failure = await host.post('delete', failed, 500)
    assert.ok(failure === undefined || failure.state === undefined)
    assert.deepEqual(await host.list(), before)
    assert.deepEqual(await host.post('check-delete', failed, 404), undefined)
  } finally {
    db.exec('DROP TRIGGER IF EXISTS fail_b4_delete')
    db.close()
  }
  const committed = { ...command, op: uuid(), preview: plan.preview }
  const receipt = await host.post('delete', committed)
  assert.equal(receipt.objects.length, 3)
  assert.equal((await host.list()).items.length, 0)
})

test('B4-C08 · 删除请求复用宿主授权和请求体上限，超限不消耗操作号', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/limit')
  const plan = await preview(host, item)
  const command = {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: plan.preview,
  }
  assert.equal((await host.post('delete', command, 413, 65537)), undefined)
  assert.deepEqual(await host.post('check-delete', command, 404), undefined)
  assert.deepEqual(await host.list(), {
    tags: [], resourceTags: [], inbox: [], pins: [], items: [item], collections: [], memberships: []
  })
  const foreign = await connect(t)
  const body = JSON.stringify(command)
  const request = (token, origin = host.origin) => fetch(host.origin + '/api/delete', {
    method: 'POST', body,
    headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: token ? 'Bearer ' + token : '' },
  })
  assert.equal((await request(null)).status, 401)
  assert.equal((await request(foreign.token)).status, 401)
  assert.equal((await request(host.token, 'null')).status, 403)
})

test('B4-C09 · 结果未知重启后只按原号核对，短时撤销不跨宿主重启', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/unknown')
  const plan = await preview(host, item)
  const command = {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: plan.preview,
  }
  const controller = new AbortController()
  const pending = fetch(host.origin + '/api/delete', {
    method: 'POST', body: JSON.stringify(command), signal: controller.signal,
    headers: { Origin: host.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + host.token },
  }).catch(() => undefined)
  controller.abort()
  await pending
  await host.stop()
  const next = await connect(t, host.id, false)
  const checkResponse = await fetch(next.origin + '/api/check-delete', {
    method: 'POST', body: JSON.stringify(command),
    headers: { Origin: next.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + next.token },
  })
  assert.ok(checkResponse.status === 200 || checkResponse.status === 404)
  const wasCommitted = checkResponse.status === 200
  if (!wasCommitted) {
    const receipt = await next.post('delete', command)
    assert.equal(receipt.op, command.op)
  }
  const current = (await next.list()).items
  assert.equal(current.length, 0)
  const undo = { op: uuid(), kind: 'undo-delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: command.op }
  if (wasCommitted) assert.deepEqual(await next.post('undo-delete', undo, 409), { state: 'expired' })
  else assert.equal((await next.post('undo-delete', undo)).kind, 'undo-delete')
})

test('B4-C16 · 恢复结果未知重启后只按原号核对且不生成第二份对象', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/restore-unknown')
  const deletedPlan = await preview(host, item)
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: deletedPlan.preview,
  })
  const restorePlan = await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version], originalId: deleted.op,
  })
  const command = {
    op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: deleted.op, preview: restorePlan.preview,
  }
  const controller = new AbortController()
  const pending = fetch(host.origin + '/api/restore', {
    method: 'POST', body: JSON.stringify(command), signal: controller.signal,
    headers: { Origin: host.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + host.token },
  }).catch(() => undefined)
  controller.abort()
  await pending
  await host.stop()
  const next = await connect(t, host.id, false)
  const checkResponse = await fetch(next.origin + '/api/check-restore', {
    method: 'POST', body: JSON.stringify(command),
    headers: { Origin: next.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + next.token },
  })
  assert.ok(checkResponse.status === 200 || checkResponse.status === 404)
  const wasCommitted = checkResponse.status === 200
  const receipt = wasCommitted ? await checkResponse.json() : await next.post('restore', command)
  assert.equal(receipt.kind, 'restore')
  assert.equal(receipt.objects[0].id, item.id)
  assert.deepEqual(await next.post('check-restore', command), receipt)
  const current = await next.list()
  assert.deepEqual(current.items.map(value => value.id), [item.id])
})

test('B4-C17 · 恢复关系故障时删除标记、关系和回执整体回滚', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/restore-atomic')
  const { collection } = await host.post('organize', {
    op: uuid(), kind: 'create', name: '恢复原子集合', icon: 'Folder', color: 'pine'
  })
  const intent = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }
  const membership = await host.post('preview-organize', intent)
  await host.post('organize', { ...intent, op: uuid(), preview: membership.preview })
  const deletedPlan = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'collection',
    targetIds: [collection.id], targetVersions: [collection.version],
  })
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'collection', targetIds: [collection.id],
    targetVersions: [collection.version], preview: deletedPlan.preview,
  })
  const restorePlan = await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'collection',
    targetIds: [collection.id], targetVersions: [collection.version], originalId: deleted.op,
  })
  const command = {
    op: uuid(), kind: 'restore', objectType: 'collection', targetIds: [collection.id],
    targetVersions: [collection.version], originalId: deleted.op, preview: restorePlan.preview,
  }
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    db.exec(`CREATE TRIGGER fail_b4_restore AFTER UPDATE OF active ON memberships
      WHEN NEW.active=1 BEGIN SELECT RAISE(FAIL, 'injected'); END`)
    const failed = await host.post('restore', command, 500)
    assert.ok(failed === undefined || failed.state === undefined)
    assert.deepEqual(await host.post('check-restore', command, 404), undefined)
    const marker = db.prepare(
      'SELECT version,operation FROM deleted_objects WHERE object_type=? AND id=?'
    ).get('collection', collection.id)
    assert.equal(marker.version, collection.version)
    assert.equal(marker.operation, deleted.op)
    const relation = db.prepare(
      'SELECT active,version FROM memberships WHERE resource_id=? AND collection_id=?'
    ).get(item.id, collection.id)
    assert.equal(relation.active, 0)
    assert.equal(relation.version, 2)
    assert.deepEqual((await host.list()).collections, [])
    assert.deepEqual((await host.list()).memberships, [])
  } finally {
    db.exec('DROP TRIGGER IF EXISTS fail_b4_restore')
    db.close()
  }
  const restored = await host.post('restore', command)
  assert.equal(restored.kind, 'restore')
  assert.equal(restored.objects[0].id, collection.id)
  assert.deepEqual(await host.post('restore', command), restored)
  assert.deepEqual(await host.post('check-restore', command), restored)
  const current = await host.list()
  assert.equal(current.collections[0].id, collection.id)
  assert.equal(current.memberships.length, 1)
  assert.equal(current.memberships[0].active, true)
  const finalDb = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    const receiptCount = finalDb.prepare('SELECT COUNT(*) AS count FROM receipts WHERE op=?').get(command.op)
    assert.equal(Number(receiptCount.count), 1)
    const markerCount = finalDb.prepare(
      'SELECT COUNT(*) AS count FROM deleted_objects WHERE object_type=? AND id=?'
    ).get('collection', collection.id)
    assert.equal(Number(markerCount.count), 0)
    const restoredRelation = finalDb.prepare(
      'SELECT active,version FROM memberships WHERE resource_id=? AND collection_id=?'
    ).get(item.id, collection.id)
    assert.equal(restoredRelation.active, 1)
    assert.equal(restoredRelation.version, 3)
  } finally { finalDb.close() }
})

test('B4-C10 · 集合恢复重新激活原关系并保留集合稳定 ID', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/collection-restore')
  const { collection } = await host.post('organize', {
    op: uuid(), kind: 'create', name: '恢复集合', icon: 'Folder', color: 'pine'
  })
  const intent = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }
  const membership = await host.post('preview-organize', intent)
  await host.post('organize', { ...intent, op: uuid(), preview: membership.preview })
  const deletedPlan = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'collection',
    targetIds: [collection.id], targetVersions: [collection.version],
  })
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'collection', targetIds: [collection.id],
    targetVersions: [collection.version], preview: deletedPlan.preview,
  })
  const preview = await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'collection',
    targetIds: [collection.id], targetVersions: [collection.version], originalId: deleted.op,
  })
  assert.equal(preview.conflicts.length, 0)
  assert.equal(preview.changes[0].active, true)
  const restored = await host.post('restore', {
    op: uuid(), kind: 'restore', objectType: 'collection', targetIds: [collection.id],
    targetVersions: [collection.version], originalId: deleted.op, preview: preview.preview,
  })
  assert.equal(restored.objects[0].id, collection.id)
  const state = await host.list()
  assert.equal(state.collections[0].id, collection.id)
  assert.equal(state.memberships[0].collectionId, collection.id)
  assert.equal(state.memberships[0].active, true)
})

test('B4-C11 · 恢复关系版本冲突时整体停止，缺失关系允许对象先恢复', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/missing-relation')
  const { collection } = await host.post('organize', {
    op: uuid(), kind: 'create', name: '缺失关系集合', icon: 'Folder', color: 'pine'
  })
  const intent = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }
  const membership = await host.post('preview-organize', intent)
  await host.post('organize', { ...intent, op: uuid(), preview: membership.preview })
  const deletedPlan = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'collection',
    targetIds: [collection.id], targetVersions: [collection.version],
  })
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'collection', targetIds: [collection.id],
    targetVersions: [collection.version], preview: deletedPlan.preview,
  })
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    db.prepare('UPDATE memberships SET version=version+1 WHERE collection_id=?').run(collection.id)
    const conflict = await host.post('preview-restore', {
      op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'collection',
      targetIds: [collection.id], targetVersions: [collection.version], originalId: deleted.op,
    })
    assert.equal(conflict.conflicts.length, 1)
    assert.deepEqual(await host.post('restore', {
      op: uuid(), kind: 'restore', objectType: 'collection', targetIds: [collection.id],
      targetVersions: [collection.version], originalId: deleted.op, preview: conflict.preview,
    }, 409), { state: 'conflict', conflicts: conflict.conflicts })
  } finally { db.close() }

  const host2 = await connect(t)
  const item2 = await save(host2, 'https://delete.example/missing-relation-2')
  const { collection: collection2 } = await host2.post('organize', {
    op: uuid(), kind: 'create', name: '缺失关系集合二', icon: 'Folder', color: 'pine'
  })
  const intent2 = { kind: 'add', resourceIds: [item2.id], collectionId: collection2.id }
  const membership2 = await host2.post('preview-organize', intent2)
  await host2.post('organize', { ...intent2, op: uuid(), preview: membership2.preview })
  const deletedPlan2 = await host2.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'collection',
    targetIds: [collection2.id], targetVersions: [collection2.version],
  })
  const deleted2 = await host2.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'collection', targetIds: [collection2.id],
    targetVersions: [collection2.version], preview: deletedPlan2.preview,
  })
  const db2 = new DatabaseSync(join(dev, 'tests', host2.id, 'library.sqlite3'))
  try { db2.prepare('DELETE FROM memberships WHERE collection_id=?').run(collection2.id) }
  finally { db2.close() }
  const missing = await host2.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'collection',
    targetIds: [collection2.id], targetVersions: [collection2.version], originalId: deleted2.op,
  })
  assert.equal(missing.missingRelations.length, 1)
  const restoredMissing = await host2.post('restore', {
    op: uuid(), kind: 'restore', objectType: 'collection', targetIds: [collection2.id],
    targetVersions: [collection2.version], originalId: deleted2.op, preview: missing.preview,
  })
  assert.deepEqual(restoredMissing.missingRelations, missing.missingRelations)
  assert.equal(restoredMissing.missingRelations.length, 1)
  assert.equal((await host2.list()).collections[0].id, collection2.id)
})

test('B4-C12 · 缺失字段、非法对象域和错误目标均在写入前拒绝', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/invalid')
  const valid = {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: 'bad-preview',
  }
  for (const body of [
    { ...valid, targetIds: undefined },
    { ...valid, objectType: 'unknown' },
    { ...valid, targetVersions: [] },
    { ...valid, targetVersions: [0] },
    { ...valid, targetIds: [item.id, item.id], targetVersions: [1, 1] },
  ]) assert.deepEqual(await host.post('delete', body, 400), { state: 'invalid' })
  assert.deepEqual(await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource',
    targetIds: [uuid()], targetVersions: [1],
  }, 409), { state: 'stale' })
  assert.deepEqual((await host.list()).items, [item])
})

test('B4-C13 · 恢复预览和提交拒绝非法对象域及长度不匹配的版本前提', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/restore-invalid')
  const deletedPlan = await preview(host, item)
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: deletedPlan.preview,
  })
  const base = {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version], originalId: deleted.op,
  }
  assert.deepEqual(await host.post('preview-restore', { ...base, objectType: 'unknown' }, 400), { state: 'invalid' })
  assert.deepEqual(await host.post('preview-restore', { ...base, targetVersions: [] }, 400), { state: 'invalid' })
  const restorePreview = await host.post('preview-restore', base)
  assert.deepEqual(await host.post('restore', {
    ...base, op: uuid(), preview: restorePreview.preview, targetVersions: [1, 2]
  }, 400), { state: 'invalid' })
})

test('B4-C14 · 恢复只能引用原始删除回执，不能借用撤销或恢复回执', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/receipt-kind')
  const deletedPlan = await preview(host, item)
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: deletedPlan.preview,
  })
  const undo = await host.post('undo-delete', {
    op: uuid(), kind: 'undo-delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: deleted.op,
  })
  const deletedAgainPlan = await preview(host, item)
  await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: deletedAgainPlan.preview,
  })
  assert.deepEqual(await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version], originalId: undo.op,
  }, 409), { state: 'conflict' })
})

test('B4-C15 · 旧删除回执不能恢复后续同址再次删除的对象', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/receipt-owner')
  const firstPlan = await preview(host, item)
  const first = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: firstPlan.preview,
  })
  const restorePreview = await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version], originalId: first.op,
  })
  await host.post('restore', {
    op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: first.op, preview: restorePreview.preview,
  })
  const secondPlan = await preview(host, item)
  await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: secondPlan.preview,
  })
  const conflict = await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version], originalId: first.op,
  })
  assert.equal(conflict.conflicts.length, 1)
  assert.deepEqual(await host.post('restore', {
    op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: first.op, preview: conflict.preview,
  }, 409), { state: 'conflict', conflicts: conflict.conflicts })
  assert.equal((await host.list()).items.length, 0)
})

test('B4-TDD-RED · 已删除资源拒绝四类关系写入并保留关系快照', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/tdd-red')
  const { collection } = await host.post('organize', {
    op: uuid(), kind: 'create', name: 'TDD 删除集合', icon: 'Folder', color: 'pine'
  })
  const addCollection = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }
  const collectionPreview = await host.post('preview-organize', addCollection)
  await host.post('organize', { ...addCollection, op: uuid(), preview: collectionPreview.preview })
  const { tag } = await host.post('organize', {
    op: uuid(), kind: 'create-tag', name: 'TDD 删除标签'
  })
  const addTag = { kind: 'tag', resourceIds: [item.id], tagId: tag.id }
  const tagPreview = await host.post('preview-organize', addTag)
  await host.post('organize', { ...addTag, op: uuid(), preview: tagPreview.preview })
  const addInbox = { kind: 'inbox', resourceIds: [item.id] }
  const inboxPreview = await host.post('preview-organize', addInbox)
  await host.post('organize', { ...addInbox, op: uuid(), preview: inboxPreview.preview })
  const addPin = { kind: 'pin', resourceIds: [item.id] }
  const pinPreview = await host.post('preview-organize', addPin)
  await host.post('organize', { ...addPin, op: uuid(), preview: pinPreview.preview })

  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    const readSnapshot = () => ({
       resource: (() => {
         const row = db.prepare(
           'SELECT id,version,url,title,address_key FROM resources WHERE id=?'
         ).get(item.id)
         return row ? { ...row } : undefined
       })(),
       marker: (() => {
         const row = db.prepare(
           "SELECT object_type,id,version,operation FROM deleted_objects WHERE object_type='resource' AND id=?"
         ).get(item.id)
         return row ? { ...row } : undefined
       })(),
      membership: db.prepare(
        'SELECT active,version FROM memberships WHERE resource_id=? AND collection_id=?'
      ).get(item.id, collection.id),
      tag: db.prepare(
        'SELECT active,version FROM resource_tags WHERE resource_id=? AND tag_id=?'
      ).get(item.id, tag.id),
      inbox: db.prepare('SELECT active,version FROM inbox WHERE resource_id=?').get(item.id),
      pin: db.prepare('SELECT position,version FROM pins WHERE resource_id=?').get(item.id),
      organizationReceipts: Number(db.prepare(
        "SELECT COUNT(*) AS count FROM receipts WHERE length(fingerprint)=33 AND substr(fingerprint,1,1)=x'02'"
      ).get().count),
    })

  const beforeDelete = readSnapshot()
  assert.ok(beforeDelete.resource)
  assert.equal(beforeDelete.resource.id, item.id)
  assert.ok(beforeDelete.resource.version >= 1)
  assert.equal(beforeDelete.marker, undefined)
  assert.ok(beforeDelete.membership)
  assert.equal(beforeDelete.membership.active, 1)
  assert.ok(beforeDelete.membership.version >= 1)
  assert.ok(beforeDelete.tag)
  assert.equal(beforeDelete.tag.active, 1)
  assert.ok(beforeDelete.tag.version >= 1)
  assert.ok(beforeDelete.inbox)
  assert.equal(beforeDelete.inbox.active, 1)
  assert.ok(beforeDelete.inbox.version >= 1)
  assert.ok(beforeDelete.pin)
  assert.ok(beforeDelete.pin.position > 0)
  assert.ok(beforeDelete.pin.version >= 1)
  assert.ok(beforeDelete.organizationReceipts >= 4)
  const deletedPlan = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version],
  })
  const deleted = await host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: deletedPlan.preview,
  })
  const afterDelete = readSnapshot()
  assert.deepEqual(afterDelete.resource, beforeDelete.resource)
  assert.deepEqual(afterDelete.marker, {
    object_type: 'resource', id: item.id, version: item.version, operation: deleted.op
  })
  assert.deepEqual({
    membership: { ...afterDelete.membership }, tag: { ...afterDelete.tag },
    inbox: { ...afterDelete.inbox }, pin: { ...afterDelete.pin },
  }, {
    membership: { active: 0, version: beforeDelete.membership.version + 1 },
    tag: { active: 0, version: beforeDelete.tag.version + 1 },
    inbox: { active: 0, version: beforeDelete.inbox.version + 1 },
    pin: { position: null, version: beforeDelete.pin.version + 1 },
  })

  const reject = async (path, body, label) => {
    const response = await fetch(host.origin + '/api/' + path, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Origin: host.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + host.token },
    })
    const text = await response.text()
    assert.ok([400, 409].includes(response.status), `${path} ${label} returned ${response.status}: ${text}`)
  }
  await reject('preview-organize', addCollection, 'collection')
  await reject('organize', { ...addCollection, op: uuid(), preview: collectionPreview.preview }, 'collection')
  await reject('preview-organize', addTag, 'tag')
  await reject('organize', { ...addTag, op: uuid(), preview: tagPreview.preview }, 'tag')
  await reject('preview-organize', addInbox, 'inbox')
  await reject('organize', { ...addInbox, op: uuid(), preview: inboxPreview.preview }, 'inbox')
  await reject('preview-organize', addPin, 'pin')
  await reject('organize', { ...addPin, op: uuid(), preview: pinPreview.preview }, 'pin')

  const afterRejectedWrites = readSnapshot()
  assert.deepEqual(afterRejectedWrites.resource, afterDelete.resource)
  assert.deepEqual(afterRejectedWrites.marker, afterDelete.marker)
  assert.deepEqual({
    membership: afterRejectedWrites.membership, tag: afterRejectedWrites.tag,
    inbox: afterRejectedWrites.inbox, pin: afterRejectedWrites.pin,
  }, {
    membership: afterDelete.membership, tag: afterDelete.tag,
    inbox: afterDelete.inbox, pin: afterDelete.pin,
  })
  assert.equal(afterRejectedWrites.organizationReceipts, afterDelete.organizationReceipts)

  const restorePreview = await host.post('preview-restore', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version], originalId: deleted.op,
  })
  await host.post('restore', {
    op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], originalId: deleted.op, preview: restorePreview.preview,
  })
  const afterRestore = readSnapshot()
  assert.deepEqual(afterRestore.resource, beforeDelete.resource)
  assert.equal(afterRestore.marker, undefined)
  assert.deepEqual({
    membership: { ...afterRestore.membership }, tag: { ...afterRestore.tag },
    inbox: { ...afterRestore.inbox }, pin: { ...afterRestore.pin },
  }, {
    membership: { active: 1, version: beforeDelete.membership.version + 2 },
    tag: { active: 1, version: beforeDelete.tag.version + 2 },
    inbox: { active: 1, version: beforeDelete.inbox.version + 2 },
    pin: { position: beforeDelete.pin.position, version: beforeDelete.pin.version + 2 },
  })
  assert.equal(afterRestore.organizationReceipts, afterDelete.organizationReceipts)
  } finally {
    db.close()
  }
})

test('B4-TDD-EDIT · 已删除资源拒绝核对和实际编辑提交', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/tdd-edit')
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    const readResource = () => db.prepare(
      'SELECT id,version,url,title,address_key,title_v,url_v,description_v,note_v,source_name_v,source_url_v ' +
      'FROM resources WHERE id=?'
    ).get(item.id)
    const countEditReceipts = () => Number(db.prepare(
      "SELECT COUNT(*) AS count FROM receipts WHERE length(fingerprint)=33 AND substr(fingerprint,1,1)=x'01'"
    ).get().count)

    const beforeResource = readResource()
    assert.ok(beforeResource)
    assert.equal(beforeResource.id, item.id)
    assert.ok(beforeResource.version >= 1)
    const beforeEditReceipts = countEditReceipts()
    const deletedPlan = await host.post('preview-delete', {
      op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource',
      targetIds: [item.id], targetVersions: [item.version],
    })
    const deleted = await host.post('delete', {
      op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
      targetVersions: [item.version], preview: deletedPlan.preview,
    })
    const readDeletedMarker = () => {
      const row = db.prepare(
        "SELECT object_type,id,version,operation FROM deleted_objects WHERE object_type='resource' AND id=?"
      ).get(item.id)
      return row ? { ...row } : undefined
    }
    const deletedMarker = readDeletedMarker()
    assert.deepEqual(deletedMarker, {
      object_type: 'resource', id: item.id, version: item.version, operation: deleted.op
    })

    const command = {
      op: uuid(), id: item.id, versions: { title: item.version }, values: { title: '不应编辑' }
    }
    const checked = await host.post('check-edit', command, 409)
    assert.equal(checked.state, 'deleted')
    assert.equal(checked.op, command.op)
    assert.equal(checked.item.id, item.id)
    const committed = await host.post('edit', command, 409)
    assert.equal(committed.state, 'deleted')
    assert.equal(committed.op, command.op)
    assert.equal(committed.item.id, item.id)
    assert.deepEqual(readResource(), beforeResource)
    assert.equal(countEditReceipts(), beforeEditReceipts)
    assert.deepEqual(readDeletedMarker(), deletedMarker)
  } finally {
    db.close()
  }
})

test('B4-C18 · 整理、删除、撤销、恢复和编辑交错后重启读回一致', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/c18')
  const { collection } = await host.post('organize', { op: uuid(), kind: 'create', name: 'C18', icon: 'Folder', color: 'pine' })
  const add = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }
  const p = await host.post('preview-organize', add)
  await host.post('organize', { ...add, op: uuid(), preview: p.preview })
  const dp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version] })
  const del = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], preview: dp.preview })
  const rp = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op })
  await host.post('restore', { op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op, preview: rp.preview })
  const edited = await host.post('edit', { op: uuid(), id: item.id, versions: { note: 1 }, values: { note: 'after restore' } })
  await host.stop()
  const next = await connect(t, host.id, false)
  assert.equal((await next.list()).items[0].note, edited.item.note)
  assert.equal((await next.list()).memberships[0].active, true)
})

test('B4-C19 · 篡改删除回执状态或删除标记时重启拒绝开库', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/c19')
  const dp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version] })
  const del = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], preview: dp.preview })
  await host.stop()
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try { db.prepare('UPDATE deleted_objects SET version=version+1 WHERE id=?').run(item.id) } finally { db.close() }
  await assert.rejects(() => startHost(host.id, false))
  assert.ok(del.op)
})

test('B4-AUD2-001 · 幽灵 deleted_objects 记录不能通过重启回放', async t => {
  const host = await connect(t)
  await save(host, 'https://delete.example/aud2-ghost')
  await host.stop()
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    db.prepare('INSERT INTO deleted_objects(object_type,id,version,deleted_at,operation) VALUES(?,?,?,?,?)')
      .run('collection', uuid(), 99, new Date().toISOString(), uuid())
  } finally { db.close() }
  await assert.rejects(() => startHost(host.id, false))
})

test('B4-AUD2-002 · 删除回执篡改 MissingRelations 后重启拒绝开库', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/aud2-missing')
  const plan = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version] })
  const receipt = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], preview: plan.preview })
  await host.stop()
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    db.prepare("UPDATE receipts SET result=json_set(result,'$.MissingRelations',json('[\"collection:tampered:id\"]')) WHERE op=?").run(receipt.op)
  } finally { db.close() }
  await assert.rejects(() => startHost(host.id, false))
})

test('B4-C20 · 删除固定资源释放槽位并在占位时报告 pin 冲突', async t => {
  const host = await connect(t)
  const first = await save(host, 'https://delete.example/c20a')
  const second = await save(host, 'https://delete.example/c20b')
  const pin = async item => { const p = await host.post('preview-organize', { kind: 'pin', resourceIds: [item.id] }); return host.post('organize', { kind: 'pin', resourceIds: [item.id], op: uuid(), preview: p.preview }) }
  await pin(first)
  const dp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [first.id], targetVersions: [first.version] })
  const del = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [first.id], targetVersions: [first.version], preview: dp.preview })
  await pin(second)
  const rp = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource', targetIds: [first.id], targetVersions: [first.version], originalId: del.op })
  assert.ok(rp.conflicts.includes(`pin:${first.id}:1`))
  await host.post('undo-delete', { op: uuid(), kind: 'undo-delete', objectType: 'resource', targetIds: [first.id], targetVersions: [first.version], originalId: del.op }, 409)
})

test('B4-C21 · inbox 与 pin 版本漂移阻断撤销和恢复', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/c21')
  for (const kind of ['inbox', 'pin']) { const p = await host.post('preview-organize', { kind, resourceIds: [item.id] }); await host.post('organize', { kind, resourceIds: [item.id], op: uuid(), preview: p.preview }) }
  const dp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version] })
  const del = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], preview: dp.preview })
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try { db.exec('UPDATE inbox SET version=version+1; UPDATE pins SET version=version+1 WHERE position IS NULL') } finally { db.close() }
  const rp = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op })
  assert.ok(rp.conflicts.includes(`inbox:${item.id}`))
  assert.ok(rp.conflicts.includes(`pin:${item.id}:1`))
  await host.post('restore', { op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op, preview: rp.preview }, 409)
  await host.post('undo-delete', { op: uuid(), kind: 'undo-delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op }, 409)
})

test('B4-C22 · 集合恢复遇软删除资源列为 missingRelations', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/c22')
  const { collection } = await host.post('organize', { op: uuid(), kind: 'create', name: 'C22', icon: 'Folder', color: 'pine' })
  const add = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }; const p = await host.post('preview-organize', add); await host.post('organize', { ...add, op: uuid(), preview: p.preview })
  const cp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'collection', targetIds: [collection.id], targetVersions: [collection.version] }); const cd = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'collection', targetIds: [collection.id], targetVersions: [collection.version], preview: cp.preview })
  const rp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version] }); await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], preview: rp.preview })
  const restore = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'collection', targetIds: [collection.id], targetVersions: [collection.version], originalId: cd.op })
  assert.deepEqual(restore.missingRelations, [`collection:${item.id}:${collection.id}`])
  await host.post('restore', { op: uuid(), kind: 'restore', objectType: 'collection', targetIds: [collection.id], targetVersions: [collection.version], originalId: cd.op, preview: restore.preview })
})

test('B4-C23 · 资源恢复遇软删除集合和标签保留有效关系', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://delete.example/c23')
  const { collection } = await host.post('organize', { op: uuid(), kind: 'create', name: 'C23', icon: 'Folder', color: 'pine' }); const { tag } = await host.post('organize', { op: uuid(), kind: 'create-tag', name: 'C23T' })
  for (const intent of [{ kind: 'add', resourceIds: [item.id], collectionId: collection.id }, { kind: 'tag', resourceIds: [item.id], tagId: tag.id }]) { const p = await host.post('preview-organize', intent); await host.post('organize', { ...intent, op: uuid(), preview: p.preview }) }
  const dp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version] }); const del = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], preview: dp.preview })
  for (const [objectType, target] of [['collection', collection], ['tag', tag]]) { const p = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType, targetIds: [target.id], targetVersions: [target.version] }); await host.post('delete', { op: uuid(), kind: 'delete', objectType, targetIds: [target.id], targetVersions: [target.version], preview: p.preview }) }
  const rp = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op })
  assert.ok(rp.missingRelations.includes(`collection:${item.id}:${collection.id}`)); assert.ok(rp.missingRelations.includes(`tag:${item.id}:${tag.id}`))
  await host.post('restore', { op: uuid(), kind: 'restore', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op, preview: rp.preview })
})

test('B4-C24 · 批量集合恢复冲突键按关系唯一区分', async t => {
  const host = await connect(t); const item = await save(host, 'https://delete.example/c24')
  const a = (await host.post('organize', { op: uuid(), kind: 'create', name: 'C24A', icon: 'Folder', color: 'pine' })).collection
  const b = (await host.post('organize', { op: uuid(), kind: 'create', name: 'C24B', icon: 'Folder', color: 'pine' })).collection
  for (const collection of [a, b]) { const intent = { kind: 'add', resourceIds: [item.id], collectionId: collection.id }; const p = await host.post('preview-organize', intent); await host.post('organize', { ...intent, op: uuid(), preview: p.preview }) }
  const dp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version] }); const del = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], preview: dp.preview })
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3')); try { db.prepare('UPDATE memberships SET active=1 WHERE resource_id=?').run(item.id) } finally { db.close() }
  const rp = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'resource', targetIds: [item.id], targetVersions: [item.version], originalId: del.op })
  assert.equal(new Set(rp.conflicts.filter(value => value.startsWith('collection:'))).size, 2)

  const batchItem = await save(host, 'https://delete.example/c24-batch')
  const c = (await host.post('organize', { op: uuid(), kind: 'create', name: 'C24C', icon: 'Folder', color: 'pine' })).collection
  const d = (await host.post('organize', { op: uuid(), kind: 'create', name: 'C24D', icon: 'Folder', color: 'pine' })).collection
  for (const collection of [c, d]) {
    const intent = { kind: 'add', resourceIds: [batchItem.id], collectionId: collection.id }
    const plan = await host.post('preview-organize', intent)
    await host.post('organize', { ...intent, op: uuid(), preview: plan.preview })
  }
  const cp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'collection', targetIds: [c.id, d.id], targetVersions: [c.version, d.version] })
  const cd = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'collection', targetIds: [c.id, d.id], targetVersions: [c.version, d.version], preview: cp.preview })
  const db2 = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try { db2.prepare('UPDATE memberships SET active=1 WHERE resource_id=?').run(batchItem.id) } finally { db2.close() }
  const cr = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'collection', targetIds: [c.id, d.id], targetVersions: [c.version, d.version], originalId: cd.op })
  assert.deepEqual(new Set(cr.conflicts.filter(value => value.startsWith('collection:'))), new Set([`collection:${batchItem.id}:${c.id}`, `collection:${batchItem.id}:${d.id}`]))

  const tagItem = await save(host, 'https://delete.example/c24-tags')
  const e = (await host.post('organize', { op: uuid(), kind: 'create-tag', name: 'C24E' })).tag
  const f = (await host.post('organize', { op: uuid(), kind: 'create-tag', name: 'C24F' })).tag
  for (const tag of [e, f]) {
    const intent = { kind: 'tag', resourceIds: [tagItem.id], tagId: tag.id }
    const plan = await host.post('preview-organize', intent)
    await host.post('organize', { ...intent, op: uuid(), preview: plan.preview })
  }
  const tp = await host.post('preview-delete', { op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'tag', targetIds: [e.id, f.id], targetVersions: [e.version, f.version] })
  const td = await host.post('delete', { op: uuid(), kind: 'delete', objectType: 'tag', targetIds: [e.id, f.id], targetVersions: [e.version, f.version], preview: tp.preview })
  const db3 = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try { db3.prepare('UPDATE resource_tags SET active=1 WHERE resource_id=?').run(tagItem.id) } finally { db3.close() }
  const tr = await host.post('preview-restore', { op: '00000000-0000-0000-0000-000000000000', kind: 'restore', objectType: 'tag', targetIds: [e.id, f.id], targetVersions: [e.version, f.version], originalId: td.op })
  assert.deepEqual(new Set(tr.conflicts.filter(value => value.startsWith('tag:'))), new Set([`tag:${tagItem.id}:${e.id}`, `tag:${tagItem.id}:${f.id}`]))
})

const emptyOp = '00000000-0000-0000-0000-000000000000'
function deletionIntent(kind, targets, objectType = 'resource') {
  return { op: emptyOp, kind, objectType, targetIds: targets.map(x => x.id), targetVersions: targets.map(x => x.version) }
}

async function deleteTargets(host, targets, type) {
  const intent = deletionIntent('delete', targets, type)
  const { preview } = await host.post('preview-delete', intent)
  return host.post('delete', { ...intent, op: uuid(), preview })
}

test('B4-C25 · 批量删除后可恢复子集，重启仍保留各自状态', async t => {
  const host = await connect(t)
  const first = await save(host, 'https://restore.example/subset-first')
  const second = await save(host, 'https://restore.example/subset-second')
  await organize(host, 'inbox', first)
  await organize(host, 'inbox', second)
  const deleted = await deleteTargets(host, [first, second])
  const intent = { ...deletionIntent('restore', [first]), originalId: deleted.op }
  const plan = await host.post('preview-restore', intent)
  assert.deepEqual(plan.objects.map(x => x.id), [first.id])
  assert.deepEqual(plan.changes.map(x => x.resourceId), [first.id])
  await host.post('restore', { ...intent, op: uuid(), preview: plan.preview })
  await host.stop()
  const next = await connect(t, host.id, false)
  assert.deepEqual((await next.list()).items.map(x => x.id), [first.id])
  assert.deepEqual((await next.post('recycle-bin')).resources.map(x => x.id), [second.id])
})

test('B4-C26 · 跨删除批次恢复只写一张回执，故障整体回滚', async t => {
  const host = await connect(t)
  const first = await save(host, 'https://restore.example/cross-first')
  const second = await save(host, 'https://restore.example/cross-second')
  const deletes = [await deleteTargets(host, [first]), await deleteTargets(host, [second])]
  const intent = { ...deletionIntent('restore', [first, second]), originalIds: deletes.map(x => x.op) }
  const plan = await host.post('preview-restore', intent)
  const command = { ...intent, op: uuid(), preview: plan.preview }
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    db.exec(`CREATE TRIGGER fail_restore BEFORE DELETE ON deleted_objects WHEN OLD.id='${second.id}'
      BEGIN SELECT RAISE(ABORT,'restore test'); END`)
    await host.post('restore', command, 500)
    await host.post('check-restore', command, 404)
    assert.deepEqual((await host.list()).items, [])
    db.exec('DROP TRIGGER fail_restore')
  } finally { db.close() }
  const receipt = await host.post('restore', command)
  assert.equal(receipt.changed, 2)
  assert.deepEqual(receipt.objects.map(x => x.id), [first.id, second.id])
  await host.stop()
  const next = await connect(t, host.id, false)
  assert.deepEqual(await next.post('check-restore', command), receipt)
  assert.equal((await next.post('recycle-bin')).counts.total, 0)
})

async function organize(host, kind, item, target = {}) {
  const intent = { kind, resourceIds: [item.id], ...target }
  const { preview } = await host.post('preview-organize', intent)
  return host.post('organize', { ...intent, op: uuid(), preview })
}

test('B4-C27 · 固定位占用证据变化使旧预览失效，显式跳过保持活跃排序', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://restore.example/occupied')
  await organize(host, 'pin', item)
  const deleted = await deleteTargets(host, [item])
  const first = await save(host, 'https://restore.example/occupant-first')
  const second = await save(host, 'https://restore.example/occupant-second')
  await organize(host, 'pin', first)
  const intent = { ...deletionIntent('restore', [item]), originalId: deleted.op }
  const plan = await host.post('preview-restore', intent)
  const key = `pin:${item.id}:1`
  assert.deepEqual(plan.conflictDetails.map(x => [x.key, x.category, x.resolvable, x.occupantId, x.occupantUrl]),
    [[key, 'pin-occupied', true, first.id, first.url]])
  const command = { ...intent, op: uuid(), preview: plan.preview }
  assert.deepEqual(await host.post('restore', command, 409), { state: 'conflict', conflicts: [key] })
  await host.post('preview-restore', { ...intent, skipConflicts: [key] }, 400)
  await organize(host, 'unpin', first)
  await organize(host, 'pin', second)
  assert.deepEqual(await host.post('restore', { ...command, skipConflicts: [key] }, 409), { state: 'stale' })
  const fresh = await host.post('preview-restore', intent)
  const receipt = await host.post('restore', { ...command, preview: fresh.preview, skipConflicts: [key] })
  assert.deepEqual(receipt.changes, [])
  await host.stop()
  const next = await connect(t, host.id, false)
  const { pins } = await next.list()
  assert.deepEqual(pins.filter(x => x.active).map(x => [x.resourceId, x.position]), [[second.id, 1]])
  assert.equal(pins.find(x => x.resourceId === item.id).version, 2)
})

test('B4-C29 · 同名、关系版本阻断恢复，篡改跳过记录拒绝开库', async t => {
  for (const type of ['collection', 'tag']) {
    const host = await connect(t)
    const create = async name => (await host.post('organize', { op: uuid(), kind: type === 'tag' ? 'create-tag' : 'create',
      name, ...(type === 'collection' ? { icon: 'Folder', color: 'pine' } : {}) }))[type]
    const original = await create('恢复原名 ' + type)
    const deleted = await deleteTargets(host, [original], type)
    const occupant = await create('占位名称 ' + type)
    const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
    try {
      db.prepare(`UPDATE ${type === 'tag' ? 'tags' : 'collections'} SET name=? WHERE id=?`).run(original.name, occupant.id)
      const intent = { ...deletionIntent('restore', [original], type), originalId: deleted.op }
      const plan = await host.post('preview-restore', intent)
      assert.deepEqual(plan.conflictDetails.map(x => [x.category, x.resolvable, x.occupantId]),
        [['name-conflict', false, occupant.id]])
      await host.post('restore', { ...intent, op: uuid(), preview: plan.preview,
        skipConflicts: [`pin:${original.id}:1`] }, 400)
    } finally { db.close() }
  }
  const host = await connect(t)
  const item = await save(host, 'https://restore.example/relations-blocked')
  await organize(host, 'pin', item)
  await organize(host, 'inbox', item)
  const deleted = await deleteTargets(host, [item])
  const intent = { ...deletionIntent('restore', [item]), originalId: deleted.op }
  const db = new DatabaseSync(join(dev, 'tests', host.id, 'library.sqlite3'))
  try {
    db.exec('UPDATE pins SET version=3; UPDATE inbox SET version=3')
    const plan = await host.post('preview-restore', intent)
    assert.deepEqual(plan.conflictDetails.map(x => [x.category, x.resolvable]),
      [['relation-version', false], ['pin-version', false]])
    await host.post('restore', { ...intent, op: uuid(), preview: plan.preview, skipConflicts: [`pin:${item.id}:1`] }, 400)
  } finally { db.close() }

  const clean = await connect(t)
  const testItem = await save(clean, 'https://restore.example/tamper')
  const removal = await deleteTargets(clean, [testItem])
  const restore = { ...deletionIntent('restore', [testItem]), originalId: removal.op }
  const baseline = await clean.post('preview-restore', restore)
  const receipt = await clean.post('restore', { ...restore, op: uuid(), preview: baseline.preview })
  await clean.stop()
  const fixture = new DatabaseSync(join(dev, 'tests', clean.id, 'library.sqlite3'))
  try {
    const saved = fixture.prepare('SELECT result,fingerprint FROM receipts WHERE op=?').get(receipt.op)
    const altered = JSON.parse(saved.result)
    const { createHash } = await import('node:crypto')
    const fingerprint = command => Buffer.concat([Buffer.from([3]), createHash('sha256').update(JSON.stringify(command)).digest()])
    assert.deepEqual(fingerprint(altered.Command), Buffer.from(saved.fingerprint))
    altered.Command.SkipConflicts = [`pin:${testItem.id}:1`]
    fixture.prepare('UPDATE receipts SET result=?,fingerprint=? WHERE op=?')
      .run(JSON.stringify(altered), fingerprint(altered.Command), receipt.op)
  } finally { fixture.close() }
  await assert.rejects(() => startHost(clean.id, false))
})

async function competingPins(host, count) {
  const resources = []
  const originalIds = []
  for (let i = 0; i < count; i++) {
    const item = await save(host, 'https://restore.example/contender-' + i)
    await organize(host, 'pin', item)
    resources.push(item)
    originalIds.push((await deleteTargets(host, [item])).op)
  }
  const intent = { ...deletionIntent('restore', resources), originalIds }
  return { resources, intent, plan: await host.post('preview-restore', intent) }
}

test('B4-C28 · 空槽多条竞争无默认分配，可保留一条或全部跳过', async t => {
  for (const keep of [true, false]) {
    const host = await connect(t)
    const { resources, intent, plan } = await competingPins(host, 3)
    const keys = resources.map(item => `pin:${item.id}:1`)
    assert.deepEqual(plan.changes, [])
    assert.deepEqual(plan.conflicts, keys)
    assert.deepEqual(plan.conflictDetails.map(x => [x.category, x.resolvable, x.peerIds.length]),
      Array.from({ length: 3 }, () => ['pin-batch-duplicate', true, 2]))
    const command = { ...intent, op: uuid(), preview: plan.preview }
    assert.deepEqual(await host.post('restore', { ...command, skipConflicts: [keys[0]] }, 409),
      { state: 'conflict', conflicts: keys.slice(1) })
    const receipt = await host.post('restore', { ...command, skipConflicts: keep ? keys.slice(0, 2) : keys })
    assert.equal(receipt.changed, keep ? 4 : 3)
    await host.stop()
    const reopened = await connect(t, host.id, false)
    const { items, pins } = await reopened.list()
    assert.deepEqual(items.map(x => x.id).sort(), resources.map(x => x.id).sort())
    assert.deepEqual(pins.filter(x => x.active).map(x => [x.resourceId, x.position]), keep ? [[resources[2].id, 1]] : [])
  }
})

test('B4-C30 · 缺失端点显示原名和稳定 ID，对象和端点可分别恢复', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://restore.example/missing-target')
  const { tag } = await host.post('organize', { op: uuid(), kind: 'create-tag', name: '原标签' })
  await organize(host, 'tag', item, { tagId: tag.id })
  const removed = await deleteTargets(host, [item])
  const endpoint = await deleteTargets(host, [tag], 'tag')
  const intent = { ...deletionIntent('restore', [item]), originalId: removed.op }
  const plan = await host.post('preview-restore', intent)
  assert.deepEqual(plan.missingDetails.map(x => [x.key, x.resourceTitle, x.targetId, x.targetName, x.reason]),
    [[`tag:${item.id}:${tag.id}`, item.title, tag.id, tag.name, 'endpoint-deleted']])
  const receipt = await host.post('restore', { ...intent, op: uuid(), preview: plan.preview })
  assert.deepEqual(receipt.missingRelations, [`tag:${item.id}:${tag.id}`])
  assert.deepEqual((await host.list()).tags, [])
  const restoreTag = { ...deletionIntent('restore', [tag], 'tag'), originalId: endpoint.op }
  const tagPlan = await host.post('preview-restore', restoreTag)
  await host.post('restore', { ...restoreTag, op: uuid(), preview: tagPlan.preview })
  await host.stop()
  const reopened = await connect(t, host.id, false)
  const state = await reopened.list()
  assert.deepEqual(state.tags.map(x => x.id), [tag.id])
  assert.deepEqual(state.items.map(x => x.id), [item.id])
  assert.deepEqual(state.resourceTags.map(x=>[x.resourceId,x.tagId,x.active]), [[item.id,tag.id,false]])
})

test('B4-C31 · 跨批次恢复携带原操作与选择，同号幂等和核对绑定原载荷', async t => {
  const host = await connect(t)
  const { resources, intent, plan } = await competingPins(host, 2)
  const key = `pin:${resources[1].id}:1`
  const alternate = `pin:${resources[0].id}:1`
  const command = { ...intent, op: uuid(), preview: plan.preview, skipConflicts: [key] }
  await host.post('preview-restore', { ...intent, originalId: intent.originalIds[0] }, 400)
  await host.post('preview-restore', { ...intent, originalIds: [intent.originalIds[0]] }, 400)
  await host.post('restore', { ...command, skipConflicts: [key, key] }, 400)
  await host.post('restore', { ...command, skipConflicts: [`pin:${resources[0].id}:0`] }, 400)
  await host.post('check-restore', command, 404)
  const receipt = await host.post('restore', command)
  assert.deepEqual(await host.post('restore', command), receipt)
  assert.deepEqual(await host.post('check-restore', command), receipt)
  assert.deepEqual(await host.post('restore', { ...command, skipConflicts: [alternate] }, 409), { state: 'mismatch' })
  assert.deepEqual(await host.post('check-restore', { ...command, originalIds: [...intent.originalIds].reverse() }, 409), { state: 'mismatch' })
})
