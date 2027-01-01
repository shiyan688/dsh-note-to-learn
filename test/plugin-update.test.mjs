import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { checkUpdate, installUpdate, pluginManagerFor } from '../lib/plugin-update.js'

test('uses the current Cordis service key and falls back on older DSH clients', () => {
  const current = {}, legacy = {}
  const context = services => ({ get: key => services[key] })
  assert.equal(pluginManagerFor(context({ 'remote:pluginManager': current, 'remote.pluginManager': legacy })), current)
  assert.equal(pluginManagerFor(context({ 'remote.pluginManager': legacy })), legacy)
  assert.equal(pluginManagerFor(context({})), undefined)
})

test('the checked-in update dialog uses the release version for local and Git installations', async () => {
  const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8')
  const { name, version, engines } = JSON.parse(await read('package.json'))
  assert.deepEqual(JSON.parse(await read('package-lock.json')).packages[''].engines, engines)
  const client = await read('dist/client.js')
  assert.ok(client.includes(engines.dsh), 'Build the client after changing the DSH compatibility range')
  const manifest = client.match(/\/\/ package\.json\s+var \w+ = \{\s*name: "([^"]+)",\s*version: "([^"]+)"/)
  assert.ok(manifest, 'Build the client before testing the release')
  assert.deepEqual(manifest.slice(1), [name, version], 'Run npm run build after a version bump')
})

test('one-click updates use the host registry and save notes before replacing the bundle', async () => {
  const calls = []
  const manager = {
    async listVersions(name, options) {
      assert.equal(name, 'dsh-note-to-learn')
      assert.deepEqual(options, {})
      return { ok: true, value: { status: 'listed', installed: '0.2.0', registry: 'https://registry.npmjs.org/', versions: [
        { version: '0.4.0-rc.1', bundle: true, prerelease: true },
        { version: '0.3.2', bundle: true, incompatible: {} },
        { version: '0.3.1', bundle: true, deprecated: 'withdrawn' },
        { version: '0.3.0', bundle: false },
        { version: '0.2.1', bundle: true },
      ] } }
    },
    async updateBundle(name, target, options) {
      calls.push([name, target, options.registry])
      assert.ok(options.requestId)
      return { ok: true, value: { step: 'install', result: { application: 'restart-required' } } }
    },
  }
  const update = await checkUpdate(manager)
  await assert.rejects(installUpdate(manager, update, async () => { throw Error('unsaved') }), /unsaved/)
  assert.deepEqual(calls, [])
  assert.match(await installUpdate(manager, update, async () => calls.push('saved')), /重启/)
  assert.deepEqual(calls, ['saved', ['dsh-note-to-learn', '0.2.1', 'https://registry.npmjs.org/']])
})

test('local copies, offline registries and rolled back updates have distinct outcomes', async () => {
  const manager = {
    listVersions: async () => ({ ok: true, value: { status: 'refused', problem: 'not-updatable' } }),
    updateBundle: async () => ({ ok: true, value: {
      step: 'install', result: { application: 'failed' }, restore: { application: 'applied' },
    } }),
  }
  assert.equal((await checkUpdate(manager)).kind, 'local')
  assert.equal((await checkUpdate(undefined)).kind, 'unsupported')
  manager.listVersions = async () => ({ ok: false, error: { message: 'offline' } })
  await assert.rejects(checkUpdate(manager), /offline/)
  await assert.rejects(installUpdate(manager, { version: '0.2.1' }, async () => {}), /恢复原版本/)
})

test('partial lists and incompatible versions are not reported as up to date', async () => {
  const list = { status: 'listed', installed: '0.2.0', versions: [], omitted: 0 }
  const manager = {
    listVersions: async () => ({ ok: true, value: list }),
    updateBundle: () => assert.fail('checking for an update must never install one'),
  }
  assert.equal((await checkUpdate(manager)).kind, 'current')
  list.versions.push({ version: '0.2.1', bundle: true, incompatible: {} })
  assert.equal((await checkUpdate(manager)).kind, 'incompatible')
  list.omitted = 2
  assert.equal((await checkUpdate(manager)).kind, 'limited')
})
