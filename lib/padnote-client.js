import { t } from './i18n.js'
import { button, element as el, openDialog, toast } from './note-ui.js'
import { showPadNoteLan } from './padnote-lan-ui.js'

const api = '/api/dsh-note-to-learn/padnote?'
const phases = {
  queued: '等待草稿',
  draft: '等待你发送',
  dispatching: '正在提交到 DSH',
  sent: '已进入 DSH 队列',
  running: 'DSH 正在处理',
  completed: '结果已可领取',
  failed: '未能交付',
  canceled: '已取消',
}

export function createPadNoteControls(bridge, mounted) {
  let active,
    disposed = false
  function request(target, action, id, keepalive = false, extra = {}) {
    return fetch(api + new URLSearchParams({ workspace: target.workspace }), {
      method: 'POST',
      credentials: 'same-origin',
      keepalive,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, session: target.session, owner: target.owner, id, ...extra }),
    }).then(async r => {
      const value = await r.json()
      if (!r.ok) throw Error(t(value.error || 'PadNote 连接失败。'))
      return value
    })
  }

  function close(target = active) {
    if (!target || target !== active) return
    active = undefined
    clearInterval(target.timer)
    target.off?.()
    window.removeEventListener('pagehide', target.onHide)
    return request(target, 'close', undefined, true).catch(() => {})
  }

  async function receive(target) {
    if (active !== target || target.busy) return
    if (mounted.getSnapshot() !== target.session) {
      await close(target)
      return
    }
    target.busy = true
    try {
      const state = await request(target, 'status')
      if (active !== target) return
      if (!state.enabled) {
        await close(target)
        return
      }
      target.state = state
      if (state.conversationBusy || state.tasks.some(task => task.status === 'running')) return
      const next = state.tasks.find(task => task.auto_dispatch !== true && task.status === 'draft') ??
        state.tasks.findLast(task => task.auto_dispatch !== true && task.status === 'queued')
      if (!next || target.presented.has(next.id) || !bridge.canPlacePadNoteDraft(target.session)) return
      const { text } = await request(target, 'draft', next.id)
      if (active === target && bridge.placePadNoteDraft(text, target.session)) target.presented.add(next.id)
    } catch (err) {
      if (active === target && target.lastError !== err.message) {
        target.lastError = err.message
        toast(err.message, true)
      }
    } finally {
      target.busy = false
    }
  }

  async function enable(target) {
    target.state = await request(target, 'enable')
    if (disposed || mounted.getSnapshot() !== target.session) {
      await request(target, 'close')
      return
    }
    active = target
    target.off = mounted.subscribe(() => {
      if (mounted.getSnapshot() !== target.session) close(target)
    })
    target.onHide = () => close(target)
    window.addEventListener('pagehide', target.onHide)
    target.timer = setInterval(() => receive(target), 2500)
  }

  async function show(workspace, session) {
    const target = active ?? { workspace, session, owner: crypto.randomUUID(), presented: new Set() }
    if (target.session !== session || target.workspace !== workspace) throw Error(t('已有工作区开启了 PadNote。'))
    if (active === target) target.state = await request(target, 'status')
    return openDialog(t('连接 PadNote'), ({ body, actions, leave }) => {
      let pending = false
      function act(name, work) {
        return button(t(name), async () => {
          if (pending) return
          pending = true
          try {
            await work()
          } catch (err) {
            toast(err.message, true)
          } finally {
            pending = false
          }
        })
      }
      function draw() {
        body.replaceChildren(el('p', {}, t('工作区：{0}', workspace)))
        actions.replaceChildren()
        if (active !== target) {
          body.append(
            el(
              'p',
              {},
              t('开启后可为此会话配对平板。每台设备可单独选择放入草稿或直接开始实验。'),
            ),
          )
          actions.append(
            act('为此会话开启', async () => {
              await enable(target)
              if (active === target) draw()
              else leave()
            }),
          )
        } else {
          if (target.state.lanAvailable) {
            body.append(el('p', {}, t('平板和电脑连上同一 Wi‑Fi，点「连接平板」生成配对二维码。')))
            actions.append(act('连接平板', async () => {
              await showPadNoteLan(target, request)
              target.state = await request(target, 'status')
              if (target.state.enabled) draw()
              else leave()
            }))
          } else body.append(
            el('p', {}, t('在同一 Wi‑Fi 的 PadNote 电脑连接助手里选择此工作区，扫码并批准设备。')),
            el(
              'a',
              { href: 'http://127.0.0.1:8766/', target: '_blank', rel: 'noopener noreferrer' },
              t('打开本机连接助手'),
            ),
          )
          for (const device of target.state.devices)
            body.append(
              el(
                'div',
                { className: 'ntl-dialog-row' },
                el('span', {}, device.name),
                act('撤销设备', async () => {
                  target.state = await request(target, 'revoke', device.id)
                  draw()
                }),
              ),
            )
          for (const task of target.state.tasks) {
            let phase = phases[task.status]
            if (task.status === 'queued' && task.auto_dispatch) phase = '等待 DSH 空闲'
            if (task.status === 'completed' && task.error) phase = '回答已返回，图片未交付'
            const row = el(
              'div',
              { className: 'ntl-dialog-row' },
              el('span', {}, task.title + ' · ' + t(phase ?? task.status)),
            )
            if (task.status === 'draft' || task.status === 'queued')
              row.append(
                act('取消任务', async () => {
                  target.state = await request(target, 'cancel', task.id)
                  draw()
                }),
              )
            if (task.status === 'draft')
              row.append(
                act('放入空草稿', () => {
                  target.presented.delete(task.id)
                  leave()
                  setTimeout(() => receive(target), 0)
                }),
              )
            body.append(row)
          }
          actions.append(
            act('刷新', async () => {
              target.state = await request(target, 'status')
              draw()
            }),
            act('关闭此连接', async () => {
              await close(target)
              leave()
            }),
          )
        }
        actions.append(button(t('关闭'), () => leave()))
      }
      draw()
    })
  }
  return {
    show,
    async hasPendingTasks() {
      if (!active) return false
      const state = await request(active, 'status')
      return state.tasks?.some(task => !['completed', 'canceled', 'failed'].includes(task.status)) ?? false
    },
    dispose() {
      disposed = true
      close()
    },
  }
}
