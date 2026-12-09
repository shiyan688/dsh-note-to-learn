import { createHash, randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { crc32 } from 'node:zlib'

export const problem = (status, message) => Object.assign(new Error(message), { status })
const hash = data => createHash('sha256').update(data).digest('hex')
const maxImage = 12 * 1024 * 1024
const marker = /^\[PadNote task ([a-f0-9-]{36})\]$/gm

// PadNote presents verified artifacts separately. A desktop-only Markdown link
// to this task's PNG would give the tablet a second, broken image.
function tabletAnswer(text, workspace, id) {
  const local = join(workspace, '.padnote-tasks', id, 'result.png').replaceAll('\\', '/')
  const short = '.padnote-tasks/' + id + '/result.png'
  return text.replace(/!?\[([^\]\n]*)\]\(([^)\n]+)\)/g, (link, caption, target) => {
    let path
    try { path = decodeURI(target.replace(/^<|>$/g, '')).replaceAll('\\', '/').replace(/^\.\//, '') }
    catch { return link }
    return path === local || path === short ? caption : link
  })
}

function field(value, limit, name, optional = false) {
  if (optional && (value === undefined || value === '')) return ''
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw problem(400, 'Invalid ' + name)
  return value
}

function submission(body) {
  const title = field(body.title, 200, 'title')
  const input = field(body.input, 12000, 'input')
  const material = field(body.material, 64000, 'material', true)
  const noteId = field(body.source?.note_id, 200, 'source.note_id')
  const revision = body.source?.note_revision
  if (
    !(Number.isSafeInteger(revision) && revision >= 0) &&
    !(typeof revision === 'string' && revision.length && revision.length <= 160)
  )
    throw problem(400, 'Invalid source.note_revision')
  const outputs = body.expected_outputs ?? []
  if (!Array.isArray(outputs) || outputs.length > 1 || outputs.some(type => type !== 'image'))
    throw problem(400, 'Supported outputs: text and PNG')
  return {
    title,
    input,
    material,
    source: { note_id: noteId, note_revision: revision },
    image: outputs.includes('image'),
  }
}

function folder(workspace, taskId, create) {
  let dir = workspace
  for (const name of ['.padnote-tasks', taskId]) {
    dir = join(dir, name)
    if (create) {
      try {
        mkdirSync(dir, { mode: 0o700 })
      } catch (err) {
        if (err.code !== 'EEXIST') throw err
      }
    }
    const s = lstatSync(dir)
    if (!s.isDirectory() || s.isSymbolicLink() || relative(dir, realpathSync(dir)) !== '')
      throw problem(409, 'Invalid task output directory')
  }
  return dir
}

function snapshotImage(workspace, id) {
  const path = join(folder(workspace, id, false), 'result.png')
  const st = lstatSync(path)
  if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1 || st.size > maxImage || st.size < 45)
    throw problem(422, 'Invalid task PNG')
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = fstatSync(fd)
    if (opened.dev !== st.dev || opened.ino !== st.ino || opened.size !== st.size || opened.nlink !== 1)
      throw problem(422, 'Task PNG changed')
    const bytes = Buffer.alloc(st.size)
    let offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (!count) throw problem(422, 'Incomplete task PNG')
      offset += count
    }
    if (
      fstatSync(fd).size !== bytes.length ||
      !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      !bytes.readUInt32BE(16) ||
      !bytes.readUInt32BE(20) ||
      bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 32_000_000 ||
      !bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))
    )
      throw problem(422, 'Invalid task PNG')
    let hasPixels = false
    for (let start = 8; start < bytes.length; ) {
      if (start + 12 > bytes.length) throw problem(422, 'Incomplete PNG chunk')
      const end = start + 8 + bytes.readUInt32BE(start)
      if (end + 4 > bytes.length || crc32(bytes.subarray(start + 4, end)) !== bytes.readUInt32BE(end))
        throw problem(422, 'Invalid PNG checksum')
      if (bytes.toString('ascii', start + 4, start + 8) === 'IDAT' && end > start + 8) hasPixels = true
      start = end + 4
    }
    if (!hasPixels) throw problem(422, 'PNG has no image data')
    return bytes
  } finally {
    closeSync(fd)
  }
}

export class PadNoteTasks {
  constructor(db, workspace) {
    this.db = db
    this.workspace = workspace
    db.exec(`
      PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY, device TEXT NOT NULL, client TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued', turn INTEGER, answer TEXT NOT NULL DEFAULT '', error TEXT,
        png BLOB, sha TEXT, UNIQUE(device,client)
      );
      CREATE INDEX IF NOT EXISTS tasks_turn ON tasks(turn);
    `)
  }

  approve(device, name) {
    field(name, 200, 'device_name')
    this.db.prepare('INSERT OR IGNORE INTO devices(id,name) VALUES(?,?)').run(device, name)
    this.device(device)
  }

  device(device) {
    const row = this.db.prepare('SELECT revoked FROM devices WHERE id=?').get(device)
    if (!row || row.revoked) throw problem(403, 'Connection is not approved')
  }

  revoke(device) {
    this.db.prepare('UPDATE devices SET revoked=1 WHERE id=?').run(device)
    this.db
      .prepare(
        "UPDATE tasks SET status='canceled', answer='', error='Connection revoked' WHERE device=? AND status IN ('queued','draft','running')",
      )
      .run(device)
  }

  submit(device, body, key) {
    this.device(device)
    const client = field(body.client_task_id, 160, 'client_task_id')
    if (key !== client) throw problem(400, 'Idempotency-Key must match client_task_id')
    const content = JSON.stringify(submission(body)),
      digest = hash(content)
    const old = this.db.prepare('SELECT id,digest FROM tasks WHERE device=? AND client=?').get(device, client)
    if (old) {
      if (old.digest !== digest) throw problem(409, 'This task ID already has different material')
      return this.result(device, old.id)
    }
    if (
      this.db.prepare("SELECT count(*) AS n FROM tasks WHERE status IN ('queued','draft','running')").get().n >= 32
    )
      throw problem(429, 'Task queue is full')
    const id = randomUUID()
    this.db
      .prepare('INSERT INTO tasks(id,device,client,digest,body) VALUES(?,?,?,?,?)')
      .run(id, device, client, digest, content)
    return this.result(device, id)
  }

  list() {
    return {
      devices: this.db.prepare('SELECT id,name FROM devices WHERE revoked=0').all(),
      tasks: this.db
        .prepare(
          "SELECT t.id,t.status,t.error,json_extract(t.body,'$.title') AS title,d.name AS device FROM tasks t JOIN devices d ON d.id=t.device WHERE d.revoked=0 ORDER BY t.rowid DESC LIMIT 48",
        )
        .all(),
    }
  }

  cancelDraft(id) {
    const result = this.db
      .prepare(
        "UPDATE tasks SET status='canceled',error='Dismissed on desktop' WHERE id=? AND status IN ('queued','draft')",
      )
      .run(id)
    if (!result.changes) throw problem(409, 'This task is no longer a draft')
  }

  draft(id) {
    const row = this.db
      .prepare("SELECT body,device FROM tasks WHERE id=? AND status IN ('queued','draft')")
      .get(id)
    if (!row) throw problem(409, 'This task is no longer waiting for a draft')
    this.device(row.device)
    const other = this.db.prepare("SELECT id FROM tasks WHERE id!=? AND status IN ('draft','running')").get(id)
    if (other) throw problem(409, 'Another PadNote task is already in this conversation')
    const b = JSON.parse(row.body)
    let instructions = ''
    if (b.image) {
      const output = join(folder(this.workspace, id, true), 'result.png')
      instructions =
        '\n\n请根据本题实际绘制 PNG 图，标清题目要求的点，用可用的绘图工具写到本任务的文件：\n' +
        output +
        '\n在本轮最终回答中给出结论。'
    }
    this.db.prepare("UPDATE tasks SET status='draft' WHERE id=?").run(id)
    return {
      text:
        '[PadNote task ' +
        id +
        ']\n' +
        b.title +
        '\n\n' +
        b.input +
        (b.material ? '\n\n' + b.material : '') +
        instructions,
    }
  }

  result(device, id) {
    this.device(device)
    const row = this.db
      .prepare('SELECT client,body,status,answer,error,sha,length(png) AS size FROM tasks WHERE id=? AND device=?')
      .get(id, device)
    if (!row) throw problem(404, 'Task not found')
    const body = JSON.parse(row.body)
    const artifacts = row.sha
      ? [{ id: 'image', name: 'result.png', media_type: 'image/png', size_bytes: row.size, sha256: row.sha }]
      : []
    const finished = row.status === 'completed' || row.status === 'failed' || row.status === 'canceled'
    const delivery = !body.image ? 'not_requested' : row.sha ? 'delivered' : finished ? 'missing' : 'pending'
    return {
      task_id: id,
      client_task_id: row.client,
      source: body.source,
      status: row.status === 'draft' ? 'queued' : row.status,
      stage: row.status,
      output: row.status === 'completed' ? tabletAnswer(row.answer, this.workspace, id) : '',
      error: row.error,
      artifacts,
      delivery: {
        status: delivery,
        expected: body.image ? ['image'] : [],
        missing: delivery === 'missing' ? ['image'] : [],
        artifact_count: artifacts.length,
      },
    }
  }

  image(device, id) {
    this.device(device)
    const row = this.db
      .prepare("SELECT png FROM tasks WHERE id=? AND device=? AND status='completed' AND sha IS NOT NULL")
      .get(id, device)
    if (!row) throw problem(404, 'Image not found')
    return Buffer.from(row.png)
  }

  observe(event) {
    const data = event.data
    if (event.type === 'turn/start') {
      this.turn = data.turn
      this.human = 0
      return
    }
    if (this.turn === undefined) return
    if (event.type === 'user/message' && data.source?.kind === 'user') {
      this.human++
      const text = (data.content ?? [])
        .filter(b => b.type === 'text')
        .map(b => b.text)
        .join('\n')
      const ids = [...text.matchAll(marker)].map(match => match[1])
      if (this.human !== 1 || ids.length !== 1) {
        this.db
          .prepare(
            "UPDATE tasks SET status='failed', answer='', error='Multiple user inputs in the same turn' WHERE turn=? AND status='running'",
          )
          .run(this.turn)
        for (const id of ids)
          this.db
            .prepare(
              "UPDATE tasks SET status='failed',error='Multiple user inputs in the same turn' WHERE id=? AND status='draft'",
            )
            .run(id)
        return
      }
      this.db
        .prepare(
          "UPDATE tasks SET turn=?,status='running' WHERE id=? AND status='draft' AND device IN (SELECT id FROM devices WHERE revoked=0)",
        )
        .run(this.turn, ids[0])
    } else if (event.type === 'assistant/message' && data.turn === this.turn) {
      const answer = (data.message?.content ?? [])
        .filter(b => b.type === 'text')
        .map(b => b.text)
        .join('\n')
        .trim()
      this.db
        .prepare("UPDATE tasks SET answer=? WHERE turn=? AND status='running'")
        .run(answer.slice(0, 120000), this.turn)
    } else if (event.type === 'turn/end' && data.turn === this.turn) {
      this.finish(data.turn, data.reason?.kind)
      this.turn = undefined
    }
  }

  finish(turn, reason) {
    const row = this.db.prepare("SELECT id,body,answer FROM tasks WHERE turn=? AND status='running'").get(turn)
    if (!row) return
    try {
      if (reason !== 'completed') throw Error('DSH turn ended: ' + reason)
      const image = JSON.parse(row.body).image ? snapshotImage(this.workspace, row.id) : null
      if (!row.answer && !image) throw Error('DSH returned no answer')
      this.db
        .prepare("UPDATE tasks SET status='completed',png=?,sha=? WHERE id=?")
        .run(image, image ? hash(image) : null, row.id)
    } catch (err) {
      const status = reason === 'completed' && row.answer ? 'completed' : 'failed'
      const detail =
        err.code === 'ENOENT' ? 'The task did not produce result.png' : String(err.message).slice(0, 240)
      this.db.prepare('UPDATE tasks SET status=?,error=? WHERE id=?').run(status, detail, row.id)
    }
  }

  close() {
    this.db
      .prepare(
        "UPDATE tasks SET status='canceled',answer='',error='Desktop workspace closed' WHERE status IN ('queued','draft','running')",
      )
      .run()
    this.db.close()
  }
}
