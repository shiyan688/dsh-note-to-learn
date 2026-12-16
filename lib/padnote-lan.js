import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const maxLineBytes = 1024 * 1024

export function createPadNoteLan({
  dataDir,
  instanceId,
  descriptor,
  spawnProcess = nodeSpawn,
  pythonPath = join(pluginRoot, 'integrations', 'padnote', 'bridge-win32-x64', 'runtime', 'python.exe'),
  hostScript = join(pluginRoot, 'integrations', 'padnote', 'bridge-win32-x64', 'dsh_plugin_host.py'),
  timeoutMs = 60_000,
}) {
  if (!/^[a-f0-9]{32}$/u.test(instanceId ?? '')) throw new TypeError('A 32-character DSH instance id is required')
  if (!dataDir || !descriptor) throw new TypeError('PadNote LAN state directory and descriptor are required')
  const stateDir = join(dataDir, 'padnote', 'lan', instanceId)
  let child
  let childClosed = Promise.resolve()
  let lineReader
  let nextId = 0
  let stderr = ''
  let closed = false
  const pending = new Map()

  function failPending(error) {
    for (const entry of pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    pending.clear()
  }

  function closeChild(spawned = child, error = new Error('PadNote LAN host closed')) {
    if (spawned && child !== spawned) return
    const current = spawned
    child = undefined
    lineReader?.close()
    lineReader = undefined
    if (current && current.exitCode == null && !current.killed) current.kill()
    failPending(error)
  }

  function start() {
    if (closed) throw new Error('PadNote LAN controls are disposed')
    if (child) return child
    stderr = ''
    const spawned = spawnProcess(pythonPath, [hostScript,
      '--state-dir', stateDir,
      '--instance-id', instanceId,
      '--descriptor', descriptor,
    ], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] })
    child = spawned
    // On Windows kill() returns before the helper releases its owner lock.
    childClosed = new Promise(resolve => spawned.once('close', () => resolve()))
    lineReader = createInterface({ input: spawned.stdout, crlfDelay: Infinity })
    lineReader.on('line', line => {
      if (Buffer.byteLength(line, 'utf8') > maxLineBytes) {
        closeChild(spawned, new Error('PadNote LAN host sent an oversized response'))
        return
      }
      let message
      try { message = JSON.parse(line) } catch {
        closeChild(spawned, new Error('PadNote LAN host returned invalid JSON'))
        return
      }
      if (typeof message?.id !== 'string') return
      const entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      clearTimeout(entry.timer)
      if (message.ok === true) entry.resolve(message.result ?? {})
      else entry.reject(new Error(typeof message.error === 'string' ? message.error : 'PadNote LAN operation failed'))
    })
    spawned.stderr?.on('data', chunk => {
      stderr = (stderr + chunk.toString('utf8')).slice(-8192)
    })
    spawned.once('error', error => closeChild(spawned, error))
    spawned.once('close', (code, signal) => {
      if (child !== spawned) return
      const detail = stderr.trim()
      closeChild(spawned, new Error(detail || `PadNote LAN host exited (${signal || code})`))
    })
    return spawned
  }

  function send(action, args = {}) {
    const current = start()
    const id = String(++nextId)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('PadNote LAN operation timed out'))
      }, timeoutMs)
      pending.set(id, { resolve, reject, timer })
      const request = JSON.stringify({ id, action, ...args }) + '\n'
      current.stdin.write(request, error => {
        if (!error) return
        const entry = pending.get(id)
        if (!entry) return
        pending.delete(id)
        clearTimeout(entry.timer)
        entry.reject(error)
      })
    })
  }

  async function control(action, args = {}) {
    if (action === 'stop') {
      const current = child
      const done = childClosed
      if (!current) {
        await done
        return { stopped: true }
      }
      try { return await send('stop') }
      finally { closeChild(current); await done }
    }
    if (!['status', 'pair', 'approve', 'revoke'].includes(action)) throw new Error('Unknown PadNote LAN action')
    return send(action, args)
  }

  return {
    available: process.platform === 'win32' && process.arch === 'x64' && existsSync(pythonPath) && existsSync(hostScript),
    control,
    dispose() {
      if (closed) return childClosed
      closed = true
      closeChild(child)
      return childClosed
    },
    isRunning() { return Boolean(child) },
  }
}
