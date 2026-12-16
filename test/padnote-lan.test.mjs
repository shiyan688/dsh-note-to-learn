import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PassThrough, Writable } from 'node:stream'
import test from 'node:test'
import { createPadNoteLan } from '../lib/padnote-lan.js'
import { createPadNoteProvider } from '../lib/padnote-provider.js'

class FakeChild extends EventEmitter {
  constructor(respond) {
    super()
    this.stdout = new PassThrough()
    this.stderr = new PassThrough()
    this.killed = false
    this.stdin = new Writable({
      write: (chunk, _encoding, callback) => {
        for (const line of chunk.toString().trimEnd().split('\n')) {
          if (!line) continue
          const message = JSON.parse(line)
          const result = respond(message)
          if (result !== undefined) setImmediate(() => this.stdout.write(JSON.stringify({ id: message.id, ok: true, result }) + '\n'))
        }
        callback()
      },
    })
  }
  kill() {
    this.killed = true
    setImmediate(() => this.emit('close', 0, null))
    return true
  }
}

const instanceId = 'a'.repeat(32)

test('PadNote LAN host starts with packaged paths and correlates JSON-line controls', async () => {
  const requests = []
  let child
  let invocation
  const host = createPadNoteLan({
    dataDir: '/data/plugin', instanceId, descriptor: '/data/plugin/padnote/active/desc.json',
    spawnProcess: (command, args, options) => {
      invocation = { command, args, options }
      child = new FakeChild(message => {
        requests.push(message)
        if (message.action === 'status') return {
          addresses: ['192.168.1.20'], requests: [{ id: 'request-1', device_name: 'Tablet' }],
          connections: [], active_address: '192.168.1.20', auto_dispatch: false,
        }
        if (message.action === 'pair') return { payload: 'PAIR', qr_svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' }
        if (message.action === 'stop') return { stopped: true }
        return {}
      })
      return child
    },
  })

  const status = await host.control('status')
  assert.equal(status.requests[0].device_name, 'Tablet')
  const pair = await host.control('pair', { address: '192.168.1.20' })
  assert.equal(pair.payload, 'PAIR')
  assert.equal(host.isRunning(), true)
  assert.deepEqual(invocation.args.slice(1, 7), ['--state-dir', join('/data/plugin', 'padnote', 'lan', instanceId),
    '--instance-id', instanceId, '--descriptor', '/data/plugin/padnote/active/desc.json'])
  assert.equal(invocation.options.shell, false)
  assert.equal(requests[0].action, 'status')
  assert.equal(requests[1].address, '192.168.1.20')
  assert.deepEqual(await host.control('stop'), { stopped: true })
  assert.equal(host.isRunning(), false)
  assert.equal(child.killed, true)
  host.dispose()
})

test('PadNote LAN host times out pending operations and dispose closes the process', async () => {
  let child
  const host = createPadNoteLan({
    dataDir: '/tmp', instanceId, descriptor: '/tmp/descriptor', timeoutMs: 10,
    spawnProcess: () => (child = new FakeChild(() => undefined)),
  })
  await assert.rejects(host.control('status'), /timed out/u)
  let released = false
  child.once('close', () => { released = true })
  await host.dispose()
  assert.equal(released, true)
  assert.equal(child.killed, true)
  assert.equal(host.isRunning(), false)
})

test('PadNote LAN controls reject unknown operations and invalid instance identifiers', async () => {
  assert.throws(() => createPadNoteLan({ dataDir: '/tmp', instanceId: 'bad', descriptor: '/tmp/desc' }), /32-character/u)
  const host = createPadNoteLan({ dataDir: '/tmp', instanceId, descriptor: '/tmp/desc', spawnProcess: () => { throw Error('must not start') } })
  await assert.rejects(host.control('shell'), /Unknown PadNote LAN action/u)
  host.dispose()
})

test('provider exposes guarded lan-* actions and disposes its host on session close', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'padnote-lan-provider-'))
  const workspace = join(directory, 'workspace')
  await mkdir(workspace)
  const session = { id: 'lan-session', header: { cwd: workspace } }
  const calls = []
  let disposed = false
  const provider = createPadNoteProvider(directory, {
    sessionFor: id => id === session.id ? session : null,
    onEvent: () => () => {}, onDispose: () => () => {},
    createLan: options => ({
      async control(action, args) {
        calls.push({ action, args, options })
        return action === 'status' ? { addresses: ['10.0.0.2'], requests: [], connections: [],
          active_address: '10.0.0.2', auto_dispatch: false } : { payload: 'PAIR', qr_svg: '<svg/>' }
      },
      dispose() { disposed = true },
    }),
    createServerInstance: () => {
      const server = new EventEmitter()
      server.listen = (_port, _host, callback) => setImmediate(callback)
      server.address = () => ({ port: 43210 })
      server.close = () => {}
      server.closeAllConnections = () => {}
      return server
    },
  })
  t.after(async () => { provider.dispose(); await rm(directory, { recursive: true, force: true }) })
  const control = (action, extra = {}, owner = 'window-A') => provider.control(workspace,
    { action, session: session.id, owner, ...extra })
  const enabled = await control('enable')
  const status = await control('lan-status')
  assert.deepEqual(status.status.addresses, ['10.0.0.2'])
  assert.equal(status.instance_id, enabled.instance_id)
  await assert.rejects(control('lan-status', {}, 'other-window'), { status: 409 })
  await control('lan-pair', { address: '10.0.0.2' })
  await control('lan-approve', { request_id: 'req-1', approved: true, auto_dispatch: false })
  await control('lan-revoke', { connection_id: 'tablet-1' })
  assert.deepEqual(calls.map(call => call.action), ['status', 'pair', 'approve', 'revoke'])
  assert.deepEqual(calls[1].args, { address: '10.0.0.2' })
  await control('close')
  assert.equal(disposed, true)
})
