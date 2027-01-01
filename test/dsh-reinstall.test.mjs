import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { transform } from 'esbuild'
import * as notesPlugin from '../lib/index.js'
import { createPadNoteProvider } from '../lib/padnote-provider.js'

const runtime = process.env.DSH_NOTE_TEST_RUNTIME
const toolNames = ['note_create', 'note_edit', 'note_figure', 'note_list', 'note_manage', 'note_read', 'note_search']

test('DSH accepts the packaged client and refuses unsupported runtime lines without an exemption', { skip: !runtime }, async () => {
  const require = createRequire(resolve(runtime, 'package.json'))
  const { evaluatePluginCompatibility } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')).href)
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const version = require('@deepseek-ai/dsh/package.json').version
  for (const release of new Set([version, '0.2.2-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5',
    '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.1'])) {
    assert.equal(evaluatePluginCompatibility(manifest, {}, release), undefined, release)
  }
  for (const release of ['0.2.0-rc.2', '0.3.0-rc.1', '0.4.0-alpha.3', '0.4.1-alpha.2', '0.5.0-rc.1']) {
    assert.equal(evaluatePluginCompatibility(manifest, {}, release)?.exempted, false, release)
  }
})

async function createOfflineAgent(t, suppressDriver = false) {
  const require = createRequire(resolve(runtime, 'package.json'))
  assert.equal(require('@deepseek-ai/dsh-agent-loop/package.json').version, require('@deepseek-ai/dsh-agent/package.json').version)
  const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href)
  const agentLoopSource = resolve(runtime, 'node_modules/@deepseek-ai/dsh-agent-loop/src')
  const copiedSource = await mkdtemp(resolve(runtime, 'padnote-host-api-test-'))
  t.after(() => rm(copiedSource, { recursive: true, force: true }))
  for (const file of ['agent', 'inbox', 'runtime-context', 'assistant-stream']) {
    const source = await readFile(resolve(agentLoopSource, file + '.ts'), 'utf8')
    const { code } = await transform(source, { loader: 'ts', format: 'esm', target: 'node24' })
    await writeFile(resolve(copiedSource, file + '.mjs'), code.replaceAll(/\.ts(?=["'])/g, '.mjs'))
  }
  const { ReactLoopAgent } = await import(pathToFileURL(resolve(copiedSource, 'agent.mjs')).href)
  const { inboxProjectionDefinition } = await import(pathToFileURL(resolve(copiedSource, 'inbox.mjs')).href)
  const { createUserMessage } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href)
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  ctx.provide('agents', { withInitiator: (_agent, run) => run() })
  let inboxState = inboxProjectionDefinition.init()
  const events = []
  const session = {
    id: 'padnote-native-queue-test',
    header: { cwd: copiedSource },
    surface: { contentGeneration: 0, nodes: [] },
    snapshotEvents: () => events,
    append(type, data) {
      const event = { type, seq: events.length, data }
      events.push(event)
      inboxState = inboxProjectionDefinition.apply(inboxState, event)
      ctx.emit('session/event', this, event)
      return event
    },
  }
  const lifetime = new AbortController()
  if (suppressDriver) lifetime.abort(new Error('Test only: suppress the turn driver and all model calls'))
  const agent = new ReactLoopAgent(
    ctx,
    session.id,
    {},
    session,
    { modelSelection: () => ({ pending: null, lastUsed: null }), inbox: () => inboxState },
    0,
    lifetime.signal,
  )
  return { ctx, session, agent, events, createUserMessage }
}

test('DSH Agent.followup queues and claims native nextTurn without a model call', { skip: !runtime }, async t => {
  const { agent, events, createUserMessage } = await createOfflineAgent(t, true)
  const message = createUserMessage({
    content: [{ type: 'text', text: '[PadNote task 00000000-0000-4000-8000-000000000000]\nOffline host API check' }],
    source: { kind: 'user' },
  })
  agent.followup(message)
  assert.deepEqual(agent.inbox.nextTurn, [message])
  assert.deepEqual(agent.inbox.nextStep, [])
  assert.deepEqual(agent.inbox.claim('next-turn', 1), [message])
  assert.deepEqual(agent.inbox.nextTurn, [])
  assert.ok(events.some(event => event.type === 'agent/inbox/spliced' && event.data.inserted[0]?.id === message.id))
})

test('native queue releases failed experiments and withdraws only the revoked tablet input', { skip: !runtime }, async t => {
  const { ctx, session, agent, events, createUserMessage } = await createOfflineAgent(t)
  const root = session.header.cwd
  const provider = createPadNoteProvider(root, {
    sessionFor: () => session,
    agentFor: () => agent,
    onEvent: fn => ctx.on('session/event', fn),
    onDispose: fn => ctx.on('session/disposed', fn),
    onAgentStatus: fn => ctx.on('agent/status', fn),
    onClaimed: fn => ctx.on('agent/inbox/claimed', fn),
    onDiscarded: fn => ctx.on('agent/inbox/discarded', fn),
  })
  const control = (action, other = {}) => provider.control(root, { action, session: session.id, owner: 'fixture', ...other })
  try {
    const { instance_id } = await control('enable')
    const { endpoint, token } = JSON.parse(await readFile(resolve(root, 'padnote', 'active', instance_id + '.json')))
    async function request(method, path, body) {
      const response = await fetch(endpoint + '/v1/connections/tablet' + path, {
        method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json',
          'idempotency-key': body.client_task_id ?? '' },
        body: JSON.stringify(body),
      })
      assert.ok(response.ok)
      return response.json()
    }
    await request('PUT', '', { device_name: 'Tablet', auto_dispatch: true })
    const submit = key => request('POST', '/runs', {
      title: key, input: 'Measure the error', source: { note_id: key, note_revision: 1 }, client_task_id: key,
    })
    // Maintenance leaves status idle while deferring native queue consumption.
    await agent.runMaintenance(async () => {
      await submit('integral')
      await submit('sampling')
      assert.equal(agent.inbox.nextTurn.length, 1)
    })
    await agent.whenIdle()
    assert.deepEqual(events.filter(e => e.type === 'turn/end').map(e => e.data.reason.kind), ['error', 'error'])
    assert.deepEqual((await control('status')).tasks.map(item => item.status), ['failed', 'failed'])
    assert.equal(agent.inbox.nextTurn.length, 0, 'the failed claim must not run again')
    await agent.runMaintenance(async () => {
      const task = await submit('withdraw')
      const human = createUserMessage({ content: [{ type: 'text', text: 'Desktop input' }], source: { kind: 'user' } })
      agent.inbox.append('next-turn', human)
      assert.equal(agent.inbox.nextTurn[0].id, task.task_id)
      await control('revoke', { id: 'tablet' })
      assert.deepEqual(agent.inbox.nextTurn, [human])
      agent.inbox.remove(human.id)
    })
    await agent.whenIdle()
    assert.equal(events.filter(event => event.type === 'turn/start').length, 2)
  } finally {
    provider.dispose()
  }
})

test('DSH run_code exposes each note tool in the agent SDK and drops them on unload', { skip: !runtime }, async t => {
  const require = createRequire(resolve(runtime, 'package.json'))
  const load = name => import(pathToFileURL(require.resolve('@deepseek-ai/' + name)).href)
  const { Context } = await load('cordis')
  const { ToolsService } = await load('dsh-tools')
  const { PtcToolRegistry } = await load('dsh-tool-registry-ptc')
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  ctx.provide('systemPrompt', { tools() {} })
  const mount = plugin => ctx.use ? ctx.use(plugin) : ctx.plugin(plugin)
  await mount(ToolsService)
  const ptc = new PtcToolRegistry(ctx, { name: 'run_code', runtime: { language: 'typescript' } })
  ctx.tools.setRoot(ptc)
  const bundle = mount(notesPlugin)
  await bundle
  const agent = { id: 'programmatic' }
  const declarations = ctx.tools.getAll(agent)
  assert.deepEqual(declarations.map(tool => tool.name), ['run_code'])
  assert.deepEqual(ptc.bindings(agent).map(tool => tool.name).sort(), toolNames)
  const sdk = ptc.renderSdk({ agent, declarations })
  for (const name of toolNames) assert.ok(sdk.includes(name + ':'), name)
  await bundle.dispose()
  assert.deepEqual(ptc.bindings(agent), [])
  assert.doesNotMatch(ptc.renderSdk({ agent, declarations }), /note_read:/)
})

test('DSH admits all note tool schemas after the bundle reloads', { skip: !runtime }, async t => {
  const require = createRequire(resolve(runtime, 'package.json'))
  const version = require('@deepseek-ai/dsh-tools/package.json').version
  for (const pkg of ['dsh-agent', 'dsh-session', 'dsh-llm'])
    assert.equal(require('@deepseek-ai/' + pkg + '/package.json').version, version)
  const { createUserMessage } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-llm')).href)
  const hostMessage = createUserMessage({
    content: [{ type: 'text', text: '[PadNote task 00000000-0000-4000-8000-000000000000]\nResearch idea' }],
    source: { kind: 'user' },
  })
  assert.equal(hostMessage.role, 'user')
  assert.match(hostMessage.id, /^[0-9a-f-]{36}$/)
  assert.deepEqual(hostMessage.source, { kind: 'user' })
  const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')).href)
  const { ToolsService, assertSupportedJsonSchema, validateJsonSchemaValue } =
    await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-tools')).href)
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  ctx.provide('systemPrompt', { tools() {} })
  const mount = plugin => ctx.use ? ctx.use(plugin) : ctx.plugin(plugin)
  await mount(ToolsService)
  if (ctx.tools.setRoot) {
    const registry = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-tool-registry-native')).href)
    await mount(registry)
  }
  const getTool = (name, agent) => ctx.tools.getAll ? ctx.tools.get(name, agent) : ctx.tools.executable(name, agent)
  const oldAgent = { id: 'open-session' }
  async function schemas(agent) {
    if (ctx.tools.getAll) return ctx.tools.getAll(agent).map(({ name, description, parameters }) => ({ name, description, parameters }))
    const toolSet = await ctx.tools.resolve({ agent, modelSelection: {}, signal: new AbortController().signal })
    try { return ctx.tools.schemas(agent, toolSet) } finally { toolSet.dispose() }
  }

  const bundle = mount(notesPlugin)
  await bundle
  const initial = await schemas(oldAgent)
  assert.deepEqual(initial.map(({ name }) => name).sort(), toolNames)
  await bundle.dispose()
  assert.deepEqual(await schemas(oldAgent), [])
  await mount(notesPlugin)
  for (const agent of [oldAgent, { id: 'fresh-session', session: { header: {} } }]) {
    const current = await schemas(agent)
    assert.deepEqual(current, initial)
    for (const { name, description, parameters } of current) {
      assert.equal(current.filter(tool => tool.name === name).length, 1)
      assert.ok(description)
      assertSupportedJsonSchema(parameters)
      assertSupportedJsonSchema(getTool(name, agent).output.schema)
    }
    await assert.rejects(getTool('note_search', agent).execute({ query: 'note' }, { agent }), /真实工作区/)
  }

  const { output } = getTool('note_read', oldAgent)
  const result = {
    pageId: 'page', title: 'Short page', sectionId: 'section', notebookId: 'book', blocks: [],
    preview: {
      status: 'ready', revision: 2,
      attachment: { attachmentId: 'preview', mediaType: 'image/webp', bytes: 400, width: 820, height: 1120, name: 'note-preview.webp' },
    },
  }
  assert.deepEqual(validateJsonSchemaValue(output.schema, result, 'value'), [])
})
