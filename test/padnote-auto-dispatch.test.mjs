import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createPadNoteProvider } from '../lib/padnote-provider.js'
import { PadNoteTasks } from '../lib/padnote-tasks.js'

test('one opted-in paired device dispatches FIFO through the native Agent queue once per idle turn', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'padnote-dsh-auto-'))
  const workspace = join(directory, 'notes')
  await mkdir(workspace)
  const session = { id: 'session-auto', header: { cwd: workspace } }
  const messages = []
  let receive, receiveStatus, syncDispatchHook
  const agent = {
    id: session.id,
    status: 'idle',
    inbox: { nextTurn: [], nextStep: [] },
    followup(message) {
      messages.push(message)
      this.status = 'running'
      syncDispatchHook?.(message)
    },
  }
  const provider = createPadNoteProvider(directory, {
    sessionFor: id => id === session.id ? session : undefined,
    agentFor: id => id === session.id ? agent : undefined,
    onEvent: fn => { receive = fn; return () => { receive = undefined } },
    onAgentStatus: fn => { receiveStatus = fn; return () => { receiveStatus = undefined } },
    onDispose: () => () => {},
  })
  t.after(async () => { provider.dispose(); await rm(directory, { recursive: true, force: true }) })
  const control = (action, other = {}) => provider.control(workspace, { session: session.id, owner: 'window', action, ...other })
  const enabled = await control('enable')
  const descriptor = join(directory, 'padnote', 'active', enabled.instance_id + '.json')
  const connection = JSON.parse(await readFile(descriptor, 'utf8'))
  const request = (method, path, body, key) => fetch(connection.endpoint + '/v1/' + path, {
    method,
    headers: { authorization: 'Bearer ' + connection.token, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: body && JSON.stringify(body),
  })
  const capabilities = await (await request('GET', 'capabilities')).json()
  assert.equal(capabilities.auto_dispatch, true)

  const approved = await request('PUT', 'connections/tablet-auto', { device_name: 'Tablet', auto_dispatch: true })
  assert.deepEqual(await approved.json(), { connection_id: 'tablet-auto', auto_dispatch: true })
  const repeated = await request('PUT', 'connections/tablet-auto', { device_name: 'Tablet', auto_dispatch: false })
  assert.deepEqual(await repeated.json(), { connection_id: 'tablet-auto', auto_dispatch: true }, 'reapproval cannot alter immutable consent')
  assert.equal((await request('PUT', 'connections/tablet-legacy', { device_name: 'Legacy' })).status, 200)

  const task = (client_task_id, input) => ({
    title: 'Research idea', input, material: '', client_task_id,
    source: { note_id: 'idea-page', note_revision: 4 }, expected_outputs: [],
  })
  agent.inbox.nextTurn = [{ id: 'human-queued', role: 'user', content: [{ type: 'text', text: 'Preserve this human question' }], source: { kind: 'user' } }]
  const [one, two] = await Promise.all([
    request('POST', 'connections/tablet-auto/runs', task('one', 'Test idea A'), 'one'),
    request('POST', 'connections/tablet-auto/runs', task('two', 'Test idea B'), 'two'),
  ])
  const first = await one.json(), second = await two.json()
  assert.equal(one.status, 202)
  assert.equal(two.status, 202)
  const queueOrder = (await control('status')).tasks.filter(item => item.auto_dispatch).reverse()
  const firstQueued = [first, second].find(task => task.task_id === queueOrder[0].id)
  const secondQueued = [first, second].find(task => task.task_id === queueOrder[1].id)
  assert.equal(messages.length, 0, 'automatic work waits behind existing native user input')
  agent.inbox.nextTurn = []
  receiveStatus({ agent, status: 'idle' })
  assert.equal(messages.length, 1)
  assert.equal(messages[0].role, 'user')
  assert.match(messages[0].id, /^[0-9a-f-]{36}$/)
  assert.deepEqual(messages[0].source, { kind: 'user' })
  assert.match(messages[0].content[0].text, new RegExp('PadNote task ' + firstQueued.task_id))
  assert.match(messages[0].content[0].text, new RegExp(firstQueued.client_task_id === 'one' ? 'Test idea A' : 'Test idea B'))
  assert.equal((await (await request('POST', 'connections/tablet-auto/runs', task('one', 'Test idea A'), 'one')).json()).task_id, first.task_id)
  assert.equal(messages.length, 1, 'idempotent retry does not enqueue twice')
  assert.equal((await (await request('POST', 'connections/tablet-legacy/runs', task('manual', 'Keep as draft'), 'manual')).json()).stage, 'queued')
  assert.equal(messages.length, 1, 'manual device remains draft-only')
  const tasks = await control('status')
  assert.ok(tasks.tasks.find(item => item.id === firstQueued.task_id).auto_dispatch)
  await assert.rejects(control('draft', { id: firstQueued.task_id }), { status: 409 }, 'automatic work cannot become a desktop draft')

  const emit = (type, data) => receive(session, { type, data })
  emit('turn/start', { turn: 1 })
  emit('user/message', { source: messages[0].source, content: messages[0].content })
  emit('assistant/message', { turn: 1, message: { content: [{ type: 'text', text: 'Experiment plan A' }] } })
  emit('turn/end', { turn: 1, reason: { kind: 'completed' } })
  syncDispatchHook = message => {
    emit('turn/start', { turn: 2 })
    emit('user/message', { source: message.source, content: message.content })
    emit('assistant/message', { turn: 2, message: { content: [{ type: 'text', text: 'Experiment plan B' }] } })
    emit('turn/end', { turn: 2, reason: { kind: 'completed' } })
  }
  agent.status = 'idle'
  agent.inbox.nextTurn = []
  receiveStatus({ agent, status: 'idle' })
  assert.equal(messages.length, 2, 'the next queued idea is sent only after the prior turn becomes idle')
  assert.match(messages[1].content[0].text, new RegExp('PadNote task ' + secondQueued.task_id))
  assert.match(messages[1].content[0].text, new RegExp(secondQueued.client_task_id === 'one' ? 'Test idea A' : 'Test idea B'))
  // DSH can synchronously notify the Session before followup() returns.
  // The persisted dispatching claim must not overwrite that running/completed state.
  syncDispatchHook = undefined
  assert.equal((await (await request('GET', `connections/tablet-auto/runs/${secondQueued.task_id}`)).json()).status, 'completed')
  assert.equal((await (await request('GET', `connections/tablet-auto/runs/${first.task_id}`)).json()).status, 'completed')

  await request('DELETE', 'connections/tablet-auto')
  assert.equal((await request('GET', `connections/tablet-auto/runs/${second.task_id}`)).status, 403)
  assert.equal((await request('PUT', 'connections/tablet-auto', { device_name: 'Tablet', auto_dispatch: true })).status, 403, 'revoked connection ids cannot be revived')
  assert.equal(messages.length, 2)
})

test('upgrades legacy device rows without opting them in; revocation wins dispatch races', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'padnote-dsh-migration-'))
  const workspace = join(directory, 'notes')
  await mkdir(workspace)
  const db = new DatabaseSync(join(directory, 'tasks.sqlite'))
  db.exec(`
    CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY, device TEXT NOT NULL, client TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued', turn INTEGER, answer TEXT NOT NULL DEFAULT '', error TEXT,
      png BLOB, sha TEXT, UNIQUE(device,client)
    );
    INSERT INTO devices(id,name) VALUES('old-id','Old tablet');
  `)
  const tasks = new PadNoteTasks(db, workspace)
  t.after(async () => { db.close(); await rm(directory, { recursive: true, force: true }) })
  assert.equal(tasks.approve('old-id', 'Old tablet', true), false, 'an existing approval stays manual')
  const body = {
    title: 'Idea', input: 'Try the experiment', material: '', client_task_id: 'task-one',
    source: { note_id: 'note', note_revision: 1 }, expected_outputs: [],
  }
  tasks.approve('new-id', 'New tablet', true)
  const result = tasks.submit('new-id', body, body.client_task_id)
  const agent = { status: 'idle', inbox: { nextTurn: [], nextStep: [] }, followup() {} }
  assert.equal(tasks.dispatchNext(agent, () => { tasks.revoke('new-id') }), true)
  assert.equal(db.prepare('SELECT status FROM tasks WHERE id=?').get(result.task_id).status, 'canceled')
  assert.equal(db.prepare('SELECT auto_dispatch FROM devices WHERE id=?').get('new-id').auto_dispatch, 0)
  assert.throws(() => tasks.approve('new-id', 'New tablet', true), { status: 403 }, 'a revoked ID can never be resurrected')
})

