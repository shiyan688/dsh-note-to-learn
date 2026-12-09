import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createPadNoteProvider } from '../lib/padnote-provider.js'

test('two approved PadNote tasks retain their source, turn and image across reconnects', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'padnote-dsh-test-'))
  const workspace = join(directory, 'notes')
  await mkdir(workspace)
  const session = { id: 'session-one', header: { cwd: workspace } }
  let receive, disposeSession
  const provider = createPadNoteProvider(directory, {
    sessionFor: id => (id === session.id ? session : null),
    onEvent: fn => {
      receive = fn
      return () => {
        receive = undefined
      }
    },
    onDispose: fn => {
      disposeSession = fn
      return () => {
        disposeSession = undefined
      }
    },
  })
  t.after(async () => {
    provider.dispose()
    await rm(directory, { recursive: true, force: true })
  })
  const control = (action, other = {}) =>
    provider.control(workspace, { session: session.id, owner: 'test-window', action, ...other })
  assert.deepEqual(await control('status'), { enabled: false })
  assert.equal(receive, undefined)
  await assert.rejects(readdir(join(directory, 'padnote')), { code: 'ENOENT' })
  const enabled = await control('enable')
  const descriptor = join(directory, 'padnote', 'active', enabled.instance_id + '.json')
  let connection = JSON.parse(await readFile(descriptor, 'utf8'))
  async function request(method, path, body, key) {
    const headers = { authorization: 'Bearer ' + connection.token, 'content-type': 'application/json' }
    if (key) headers['idempotency-key'] = key
    return fetch(connection.endpoint + '/v1/' + path, { method, headers, body: body && JSON.stringify(body) })
  }
  const device = 'connections/tablet-A',
    other = 'connections/tablet-B'
  const approve = async d => assert.equal((await request('PUT', d, { device_name: d })).status, 200)
  assert.equal((await fetch(connection.endpoint + '/v1/capabilities')).status, 403)
  await approve(device)
  await approve(other)
  const questions = [
    {
      title: 'Minimum',
      input: 'Plot y=(x-2)^2-1',
      material: 'Find the minimum.',
      client_task_id: 'first',
      source: { note_id: 'page-A', note_revision: 2 },
      expected_outputs: ['image'],
    },
    {
      title: 'Maximum',
      input: 'Plot y=-(x+1)^2+4',
      material: 'Find the maximum.',
      client_task_id: 'second',
      source: { note_id: 'page-B', note_revision: 9 },
      expected_outputs: ['image'],
    },
  ]
  async function submit(body) {
    const res = await request('POST', device + '/runs', body, body.client_task_id)
    assert.equal(res.status, 202)
    return res.json()
  }
  const [first, second, duplicate] = await Promise.all([
    submit(questions[0]),
    submit(questions[1]),
    submit(questions[0]),
  ])
  assert.equal(duplicate.task_id, first.task_id)
  assert.equal(
    (await request('POST', device + '/runs', { ...questions[0], input: 'different' }, 'first')).status,
    409,
  )
  assert.equal((await control('status')).tasks.length, 2)
  const emit = (type, data, source = session) => receive(source, { type, data })
  const human = text => emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
  const answer = (turn, text) =>
    emit('assistant/message', { turn, message: { content: [{ type: 'text', text }] } })
  const expectedHashes = []
  // The second submission finishes first. Reading the newest file or assistant reply would swap these.
  for (const [number, task, name, conclusion] of [
    [1, second, 'maximum', 'Maximum (-1, 4)'],
    [2, first, 'minimum', 'Minimum (2, -1)'],
  ]) {
    const draft = await control('draft', { id: task.task_id })
    assert.ok(draft.text.includes(task.task_id))
    assert.ok(draft.text.includes(task === first ? questions[0].input : questions[1].input))
    await assert.rejects(control('draft', { id: task === first ? second.task_id : first.task_id }), {
      status: 409,
    })
    emit('turn/start', { turn: number })
    human(draft.text + '\nUse a red marker.')
    emit('user/message', { source: { kind: 'runtime-context' }, content: [{ type: 'text', text: 'context' }] })
    const file = join(workspace, '.padnote-tasks', task.task_id, 'result.png')
    answer(number, conclusion + '\n![plot](' + file.replaceAll('\\','/') + ')')
    emit(
      'assistant/message',
      { turn: number, message: { content: [{ type: 'text', text: 'Another workspace' }] } },
      { id: 'other', header: { cwd: workspace } },
    )
    const png = await readFile(new URL('./fixtures/padnote/' + name + '.png', import.meta.url))
    await writeFile(file, png)
    emit('turn/end', { turn: number, reason: { kind: 'completed' } })
    const url = device + '/runs/' + task.task_id
    const result = await (await request('GET', url)).json()
    assert.equal(result.output, conclusion + '\nplot')
    assert.equal(result.status, 'completed')
    assert.deepEqual(result.source, task.source)
    assert.equal(result.artifacts[0].sha256, createHash('sha256').update(png).digest('hex'))
    expectedHashes.push(result.artifacts[0].sha256)
    await writeFile(file, 'workspace changed after the turn')
    assert.deepEqual(Buffer.from(await (await request('GET', url + '/artifacts/image')).arrayBuffer()), png)
    assert.equal((await request('GET', other + '/runs/' + task.task_id + '/artifacts/image')).status, 404)
  }
  assert.notEqual(...expectedHashes)
  assert.equal((await submit(questions[0])).status, 'completed')
  const mixed = await submit({ ...questions[0], client_task_id: 'mixed' })
  const mixedDraft = await control('draft', { id: mixed.task_id })
  emit('turn/start', { turn: 3 })
  human(mixedDraft.text)
  human('An unrelated private question')
  answer(3, 'Private answer')
  emit('turn/end', { turn: 3, reason: { kind: 'completed' } })
  const mixedResult = await (await request('GET', device + '/runs/' + mixed.task_id)).json()
  assert.equal(mixedResult.status, 'failed')
  assert.equal(mixedResult.output, '')
  const missing = await submit({ ...questions[0], client_task_id: 'missing' })
  const missingDraft = await control('draft', { id: missing.task_id })
  emit('turn/start', { turn: 4 })
  human(missingDraft.text)
  answer(4, 'Minimum (2, -1).')
  emit('turn/end', { turn: 4, reason: { kind: 'completed' } })
  const missingResult = await (await request('GET', device + '/runs/' + missing.task_id)).json()
  assert.equal(missingResult.output, 'Minimum (2, -1).')
  assert.equal(missingResult.delivery.status, 'missing')
  assert.deepEqual(missingResult.artifacts, [])
  const pending = await submit({ ...questions[0], client_task_id: 'pending' })
  disposeSession(session)
  assert.equal(receive, undefined)
  await assert.rejects(readFile(descriptor), { code: 'ENOENT' })
  await assert.rejects(request('GET', device + '/runs/' + first.task_id))
  await control('enable')
  connection = JSON.parse(await readFile(descriptor, 'utf8'))
  assert.equal((await submit(questions[0])).status, 'completed')
  assert.equal((await (await request('GET', device + '/runs/' + pending.task_id)).json()).status, 'canceled')
  await control('revoke', { id: 'tablet-A' })
  assert.equal((await request('GET', device + '/runs/' + first.task_id + '/artifacts/image')).status, 403)
  assert.equal((await request('PUT', device, { device_name: 'tablet-A' })).status, 403)
})
