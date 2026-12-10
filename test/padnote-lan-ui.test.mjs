import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const executablePath = process.env.DSH_NOTE_TEST_BROWSER

test('pick a Wi-Fi address, display the QR, authorize the tablet and revoke from DSH', {
  skip: !executablePath, timeout: 30000,
}, async t => {
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../lib/padnote-lan-ui.js', import.meta.url))],
    bundle: true, write: false, format: 'iife', globalName: 'padnote',
  })
  const browser = await chromium.launch({executablePath, headless: true})
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<html lang="zh"><body></body></html>')
  await page.addScriptTag({content: bundle.outputFiles[0].text})
  await page.evaluate(() => {
    window.operations = []
    const status = {addresses: ['192.168.1.18', '10.0.0.17'], active_address: null,
      auto_dispatch: true, requests: [], connections: []}
    async function request(_target, action, _id, _keepalive, params) {
      if (action === 'lan-status') return {enabled: true, status: structuredClone(status)}
      window.operations.push([action, params])
      if (action === 'lan-pair') {
        status.active_address = params.address
        status.requests = [{id: 'tablet-request', device_name: 'Test tablet'}]
        return {payload: {url: 'https://10.0.0.17:8768'}, qr_svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10H0z"/></svg>'}
      }
      if (action === 'lan-approve') {
        status.requests = []
        status.connections = [{id: 'test-pair', device_name: 'Test tablet', auto_dispatch: params.auto_dispatch}]
      }
      if (action === 'lan-revoke') status.connections = []
      return {}
    }
    void window.padnote.showPadNoteLan({}, request)
  })
  await page.getByRole('button', {name: '生成配对二维码'}).click()
  await page.getByRole('combobox').selectOption('10.0.0.17')
  await page.getByRole('button', {name: '确定', exact: true}).click()
  await page.locator('.ntl-padnote-qr svg, .ntl-padnote-qr img').waitFor({state: 'visible'})
  await page.getByRole('button', {name: '批准并允许自动开始'}).click()
  await page.getByText('已配对：Test tablet · 自动开始').waitFor()
  await page.getByRole('button', {name: '撤销此平板连接'}).click()
  await page.getByText('尚无待配对或已授权的平板。').waitFor()
  assert.deepEqual(await page.evaluate(() => window.operations), [
    ['lan-pair', {address: '10.0.0.17'}],
    ['lan-approve', {request_id: 'tablet-request', approved: true, auto_dispatch: true}],
    ['lan-revoke', {connection_id: 'test-pair'}],
  ])
})
