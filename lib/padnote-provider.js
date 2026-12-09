import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { isAbsolute, join, relative } from 'node:path'
import { PadNoteTasks, problem } from './padnote-tasks.js'

const deviceId = /^[A-Za-z0-9_-]{1,128}$/
const maxBody = 384 * 1024

async function jsonBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw problem(415, 'Expected JSON')
  let size = 0
  const chunks = []
  for await (const part of req) {
    size += part.length
    if (size > maxBody) throw problem(413, 'Task is too large')
    chunks.push(part)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch {
    /* Report a single input error. */
  }
  throw problem(400, 'Invalid task JSON')
}

function send(response, status, value) {
  const image = Buffer.isBuffer(value)
  response.writeHead(status, {
    'content-type': image ? 'image/png' : 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(image ? value : JSON.stringify(value))
}

function handleAssistant(active, request, response) {
  async function dispatch() {
    const supplied = Buffer.from(request.headers.authorization ?? '')
    if (
      !active.open ||
      Date.now() > active.expires ||
      request.headers.origin ||
      request.headers.host !== active.host ||
      supplied.length !== active.auth.length ||
      !timingSafeEqual(supplied, active.auth)
    )
      throw problem(403, 'Desktop connection unavailable')
    const path = (request.url ?? '').split('/')
    const method = request.method
    if (method === 'GET' && request.url === '/v1/capabilities')
      return send(response, 200, {
        kind: 'dsh',
        instance_id: active.id,
        version: 1,
        manual_submission: true,
        outputs: ['text', 'image/png'],
      })
    const [, v1, connections, device, runs, id, artifacts, artifact] = path
    if (v1 !== 'v1' || connections !== 'connections' || !deviceId.test(device ?? ''))
      throw problem(404, 'Unknown provider route')
    const tasks = active.tasks
    if (path.length === 4 && method === 'PUT') {
      const body = await jsonBody(request)
      if (!active.open) throw problem(410, 'Desktop connection closed')
      tasks.approve(device, body.device_name)
      return send(response, 200, { connection_id: device })
    }
    if (path.length === 4 && method === 'DELETE') {
      tasks.revoke(device)
      return send(response, 200, { revoked: true })
    }
    tasks.device(device)
    if (runs === 'runs' && path.length === 5 && method === 'POST') {
      const body = await jsonBody(request)
      if (!active.open) throw problem(410, 'Desktop connection closed')
      return send(response, 202, tasks.submit(device, body, request.headers['idempotency-key']))
    }
    if (runs === 'runs' && path.length === 6 && method === 'GET')
      return send(response, 200, tasks.result(device, id))
    if (
      runs === 'runs' &&
      path.length === 8 &&
      artifacts === 'artifacts' &&
      artifact === 'image' &&
      method === 'GET'
    )
      return send(response, 200, tasks.image(device, id))
    throw problem(404, 'Unknown provider route')
  }
  dispatch().catch(err => {
    if (!response.destroyed)
      send(response, err.status ?? 500, { error: err.status ? err.message : 'Desktop operation failed' })
  })
}

// The Windows connection assistant alone owns Wi-Fi, TLS, QR approval and device tokens.
// This provider is discoverable by the same Windows account only while a notebook opts in.
export function createPadNoteProvider(dataDir, { sessionFor, onEvent, onDispose, isRunning = () => false }) {
  let active,
    disposed = false
  let changing = Promise.resolve()

  function stop(target = active) {
    if (!target?.open) return
    target.open = false
    if (active === target) active = undefined
    clearInterval(target.timer)
    for (const off of target.off) off?.()
    target.server?.close()
    target.server?.closeAllConnections()
    try {
      if (target.published) rmSync(target.descriptor, { force: true })
    } finally {
      target.tasks.close()
    }
  }

  async function enable(workspace, sessionId, owner) {
    if (active) throw problem(409, '已有工作区开启了 PadNote。')
    if (!isAbsolute(workspace)) throw problem(400, '请选择本地 DSH 工作区。')
    const root = realpathSync(workspace)
    const session = sessionFor(sessionId)
    if (!session?.header?.cwd || relative(root, realpathSync(session.header.cwd)) !== '')
      throw problem(409, '请先在这个工作区打开一个 DSH 会话。')
    const id = createHash('sha256')
      .update(root + '\0' + sessionId)
      .digest('hex')
      .slice(0, 32)
    const folder = join(dataDir, 'padnote', 'active')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(join(dataDir, 'padnote', id + '.sqlite'))
    try {
      db.exec('PRAGMA busy_timeout=250; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;')
    } catch {
      db.close()
      throw problem(409, '此工作区的 PadNote 连接已由另一个窗口打开。')
    }
    let tasks
    try {
      tasks = new PadNoteTasks(db, root)
      db.prepare(
        "UPDATE tasks SET status='canceled',answer='',error='Previous desktop session ended' WHERE status IN ('queued','draft','running')",
      ).run()
    } catch (err) {
      db.close()
      throw err
    }
    const secret = randomBytes(32).toString('base64url')
    const target = {
      id,
      owner,
      workspace,
      sessionId,
      tasks,
      open: true,
      off: [],
      expires: Date.now() + 90_000,
      descriptor: join(folder, id + '.json'),
      auth: Buffer.from('Bearer ' + secret),
    }
    const server = (target.server = createServer({ requestTimeout: 10000, headersTimeout: 8000 }, (req, res) =>
      handleAssistant(target, req, res),
    ))
    try {
      await new Promise((yes, no) => {
        server.once('error', no)
        server.listen(0, '127.0.0.1', yes)
      })
      if (disposed || sessionFor(sessionId) !== session) throw problem(410, '工作区已关闭。')
      target.host = '127.0.0.1:' + server.address().port
      const description = {
        protocol: 'padnote-dsh-provider-v1',
        instance_id: id,
        workspace: root,
        session_id: sessionId,
        endpoint: 'http://' + target.host,
        token: secret,
      }
      const temp = target.descriptor + '.' + randomBytes(8).toString('hex') + '.tmp'
      try {
        writeFileSync(temp, JSON.stringify(description), { mode: 0o600, flag: 'wx' })
        renameSync(temp, target.descriptor)
      } finally {
        rmSync(temp, { force: true })
      }
      target.published = true
      target.off.push(
        onEvent((source, event) => {
          if (source === session && target.open) target.tasks.observe(event)
        }),
      )
      target.off.push(
        onDispose(source => {
          if (source === session) stop(target)
        }),
      )
      target.timer = setInterval(() => {
        if (Date.now() > target.expires) stop(target)
      }, 10000)
      target.timer.unref?.()
      active = target
    } catch (err) {
      stop(target)
      throw err
    }
  }

  async function change(workspace, body) {
    if (
      disposed ||
      typeof workspace !== 'string' ||
      !workspace ||
      typeof body.session !== 'string' ||
      !deviceId.test(body.owner ?? '')
    )
      throw problem(400, '无效的 PadNote 工作区。')
    const { session, owner, action } = body
    if (action === 'enable' && !active) await enable(workspace, session, owner)
    if (!active) return { enabled: false }
    if (active.sessionId !== session || active.workspace !== workspace || active.owner !== owner) {
      if (action === 'status' || action === 'close') return { enabled: false }
      throw problem(409, '已有工作区开启了 PadNote。')
    }
    if (action === 'close') {
      stop()
      return { enabled: false }
    }
    active.expires = Date.now() + 90_000
    const conversationBusy = active.tasks.turn !== undefined || isRunning(session)
    if (action === 'draft') {
      if (conversationBusy) throw problem(409, '请等待当前回答完成。')
      return active.tasks.draft(body.id)
    }
    if (action === 'revoke') active.tasks.revoke(body.id)
    else if (action === 'cancel') active.tasks.cancelDraft(body.id)
    else if (action !== 'status' && action !== 'enable') throw problem(400, 'Unknown PadNote action')
    return { enabled: true, instance_id: active.id, conversationBusy, ...active.tasks.list() }
  }

  return {
    control(workspace, body) {
      const result = changing.then(() => change(workspace, body))
      changing = result.catch(() => {})
      return result
    },
    dispose() {
      disposed = true
      stop()
    },
  }
}
