import { t } from './i18n.js'
import { button, element as el, chooseDialog, openDialog, toast } from './note-ui.js'

function qrSvgNode(svg) {
  const sourceText = /<svg\b[^>]*\bxmlns=/iu.test(svg)
    ? svg
    : svg.replace(/<svg\b/iu, '<svg xmlns="http://www.w3.org/2000/svg"')
  const parsed = new DOMParser().parseFromString(sourceText, 'image/svg+xml')
  const source = parsed.documentElement
  if (source.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error(t('无法显示配对二维码。'))
  const allowedTags = new Set(['svg', 'g', 'path', 'rect', 'circle'])
  const allowedAttrs = /^(xmlns|width|height|viewBox|fill|stroke|stroke-width|d|x|y|rx|ry|shape-rendering)$/u
  for (const node of [source, ...source.querySelectorAll('*')]) {
    if (!allowedTags.has(node.localName)) throw new Error(t('配对二维码格式无效。'))
    for (const attr of [...node.attributes]) if (!allowedAttrs.test(attr.name)) node.removeAttribute(attr.name)
  }
  return document.importNode(source, true)
}

export async function showPadNoteLan(target, request) {
  async function readStatus() {
    const response = await request(target, 'lan-status')
    return response.status ?? response
  }
  let state = await readStatus()
  let pair
  let pending = false
  let dialogOpen = true
  let poll
  const result = await openDialog(t('连接平板'), ({ body, actions, leave }) => {
    function act(label, work, options = {}) {
      return button(t(label), async () => {
        if (pending) return
        pending = true
        try { await work() }
        catch (error) { toast(error.message, true) }
        finally { pending = false }
      }, options)
    }
    async function refresh() {
      const fresh = await readStatus()
      if (JSON.stringify(fresh) !== JSON.stringify(state)) {
        state = fresh
        draw()
      }
    }
    async function selectAddress() {
      const addresses = Array.isArray(state.addresses) ? state.addresses : []
      if (!addresses.length) { toast(t('没有可用的局域网地址。'), true); return }
      const address = addresses.length === 1 ? addresses[0] : await chooseDialog(
        t('选择网络地址'), t('请选择平板可访问的 Wi‑Fi 地址。'),
        addresses.map(value => [value, value]),
      )
      if (!address) return
      pair = await request(target, 'lan-pair', undefined, false, { address })
      state = await readStatus()
      draw()
    }
    async function approve(requestId, autoDispatch) {
      await request(target, 'lan-approve', undefined, false, {
        request_id: requestId, approved: true, auto_dispatch: autoDispatch,
      })
      pair = undefined
      state = await readStatus()
      draw()
    }
    async function decline(requestId) {
      await request(target, 'lan-approve', undefined, false, {
        request_id: requestId, approved: false, auto_dispatch: false,
      })
      state = await readStatus()
      draw()
    }
    function draw() {
      const status = state
      body.replaceChildren(
        el('p', {}, t('连接平板与此 DSH 会话使用的同一 Wi‑Fi 网络。扫码后选择手动确认或自动开始。')),
      )
      if (status.active_address) body.append(el('p', {}, t('当前地址：{0}', status.active_address)))
      actions.replaceChildren(
        act(pair ? '更换网络地址' : '生成配对二维码', selectAddress),
        act('刷新', refresh),
        act('停止平板连接', async () => { await request(target, 'lan-stop'); leave() }),
        button(t('关闭'), () => leave()),
      )
      if (pair?.qr_svg) {
        try { body.append(el('div', { className: 'ntl-padnote-qr' }, qrSvgNode(pair.qr_svg))) }
        catch (error) { body.append(el('p', { role: 'alert' }, error.message)) }
      }
      for (const item of status.requests ?? []) {
        const row = el('div', { className: 'ntl-dialog-row' }, el('span', {}, t('待配对：{0}', item.device_name || item.id)))
        if (status.auto_dispatch === true) row.append(act('批准并允许自动开始', () => approve(item.id, true), { className: 'ntl-primary' }))
        row.append(act('批准为手动确认', () => approve(item.id, false), { className: 'ntl-primary' }))
        row.append(act('拒绝', () => decline(item.id)))
        body.append(row)
      }
      for (const connection of status.connections ?? []) {
        const mode = connection.auto_dispatch ? t('自动开始') : t('手动确认')
        body.append(el('div', { className: 'ntl-dialog-row' },
          el('span', {}, t('已配对：{0} · {1}', connection.device_name || connection.id, mode)),
          act('撤销此平板连接', async () => {
            await request(target, 'lan-revoke', undefined, false, { connection_id: connection.id })
            state = await readStatus()
            draw()
          }),
        ))
      }
      if (!status.requests?.length && !status.connections?.length)
        body.append(el('p', {}, t('尚无待配对或已授权的平板。')))
    }
    body.closest('dialog').addEventListener('close', () => {
      dialogOpen = false
      clearInterval(poll)
    }, { once: true })
    draw()
    poll = setInterval(() => {
      if (dialogOpen && !pending) refresh().catch(error => toast(error.message, true))
    }, 3000)
  })
  return result
}
