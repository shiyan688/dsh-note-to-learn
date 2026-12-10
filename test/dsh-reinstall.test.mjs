import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { transform } from 'esbuild'
import * as notesPlugin from '../lib/index.js'

const runtime = process.env.DSH_NOTE_TEST_RUNTIME

test('official DSH alpha.2 Agent.followup queues and claims native nextTurn without a model call', { skip: !runtime }, async t => {
  const require = createRequire(resolve(runtime, 'package.json'))
  assert.equal(require('@deepseek-ai/dsh-agent-loop/package.json').version, '0.2.3-alpha.2')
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
  let inboxState = inboxProjectionDefinition.init()
  const events = []
  const session = {
    id: 'padnote-native-queue-test',
    header: { cwd: '/tmp' },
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
  lifetime.abort(new Error('Test only: suppress the turn driver and all model calls'))
  const agent = new ReactLoopAgent(
    ctx,
    session.id,
    {},
    session,
    { modelSelection: () => ({ pending: null, lastUsed: null }), inbox: () => inboxState },
    0,
    lifetime.signal,
  )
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

test('DSH alpha.2 admits all note tool schemas after the bundle reloads', { skip: !runtime }, async t => {
  const require = createRequire(resolve(runtime, 'package.json'))
  assert.equal(require('@deepseek-ai/dsh-tools/package.json').version, '0.2.3-alpha.2')
  assert.equal(require('@deepseek-ai/dsh-agent/package.json').version, '0.2.3-alpha.2')
  assert.equal(require('@deepseek-ai/dsh-session/package.json').version, '0.2.3-alpha.2')
  assert.equal(require('@deepseek-ai/dsh-llm/package.json').version, '0.2.3-alpha.2')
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
  await ctx.plugin(ToolsService)
  const oldAgent = { id: 'open-session' }
  const names = ['note_create', 'note_edit', 'note_figure', 'note_list', 'note_manage', 'note_read', 'note_search']
  async function schemas(agent) {
    const toolSet = await ctx.tools.resolve({ agent, modelSelection: {}, signal: new AbortController().signal })
    try { return ctx.tools.schemas(agent, toolSet) } finally { toolSet.dispose() }
  }

  const bundle = ctx.plugin(notesPlugin)
  await bundle
  const initial = await schemas(oldAgent)
  assert.deepEqual(initial.map(({ name }) => name).sort(), names)
  await bundle.dispose()
  assert.deepEqual(await schemas(oldAgent), [])
  await ctx.plugin(notesPlugin)
  for (const agent of [oldAgent, { id: 'fresh-session', session: { header: {} } }]) {
    const current = await schemas(agent)
    assert.deepEqual(current, initial)
    for (const { name, description, parameters } of current) {
      assert.equal(current.filter(tool => tool.name === name).length, 1)
      assert.ok(description)
      assertSupportedJsonSchema(parameters)
      assertSupportedJsonSchema(ctx.tools.executable(name, agent).output.schema)
    }
    await assert.rejects(ctx.tools.executable('note_search', agent).execute({ query: 'note' }, { agent }), /真实工作区/)
  }

  const { output } = ctx.tools.executable('note_read', oldAgent)
  const result = {
    pageId: 'page', title: 'Short page', sectionId: 'section', notebookId: 'book', blocks: [],
    preview: {
      status: 'ready', revision: 2,
      attachment: { attachmentId: 'preview', mediaType: 'image/webp', bytes: 400, width: 820, height: 1120, name: 'note-preview.webp' },
    },
  }
  assert.deepEqual(validateJsonSchemaValue(output.schema, result, 'value'), [])
})
