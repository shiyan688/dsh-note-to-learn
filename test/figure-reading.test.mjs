import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { FIGURE_JSON_LIMIT, noteFigureMarkdown } from '../lib/note-figures.js'

const executablePath = process.env.DSH_NOTE_TEST_BROWSER
const root = fileURLToPath(new URL('..', import.meta.url))
const axes = { type: 'plot', title: 'Measurements', x: { label: 'Time' }, y: { label: 'Signal' } }
const shared = { ...axes, panels: [
  { title: 'A', series: [{ label: 'Trial', points: [[0, 1], [1, 3]] }] },
  { title: 'B', series: [{ label: 'Trial', points: [[0, 4], [2, 7], [3, 5], [4, 8, 7, 9]] }] },
] }

function pageWith(markdown) {
  return { id: 'test', title: 'Example', strokes: [], blocks: [
    { kind: 'text', placement: 'flow', id: 'body', x: 38, y: 38, width: 744, height: 44, markdown, text: markdown },
  ] }
}

test('scientific figures in the 420px reader', { skip: !executablePath, timeout: 45_000 }, async t => {
  const bundle = await build({
    stdin: { contents: 'export { mountPaper, reviewPaperPage, exportPaperPage } from "./lib/paper.js"; ' +
      'export { setLanguage } from "./lib/i18n.js"', resolveDir: root },
    bundle: true, write: false, format: 'iife', platform: 'browser', globalName: 'Notes',
  })
  const browser = await chromium.launch({ executablePath, headless: true })
  t.after(() => browser.close())
  const tab = await browser.newPage({ viewport: { width: 420, height: 900 } })
  tab.setDefaultTimeout(4000)
  await tab.setContent('<!doctype html><style>body{margin:0}</style><div id="root" style="height:900px"></div>')
  await tab.addStyleTag({ content: await readFile(new URL('../lib/paper.css', import.meta.url), 'utf8') })
  await tab.addScriptTag({ content: bundle.outputFiles[0].text })
  const mount = async page => tab.evaluate(page => {
    window.editor?.destroy()
    Notes.setLanguage('en')
    window.editor = Notes.mountPaper(document.querySelector('#root'), { page, editable: false })
  }, page)
  const slider = tab.locator('.nl-plot-probe input')
  const readout = tab.locator('.nl-plot-readout')

  await t.test('the cursor follows x, keeps the longest series reachable and never marks a missing sample', async () => {
    await mount(pageWith(noteFigureMarkdown(shared)))
    const pictures = () => tab.locator('.nl-plot-panel canvas').evaluateAll(nodes => nodes.map(node => node.toDataURL()))
    const idle = await pictures()
    await tab.locator('.nl-plot-explore summary').click()
    assert.equal(await slider.getAttribute('max'), '4')
    assert.match(await readout.textContent(), /Time 0\nA · Signal 1\nB · Signal 4/)
    await slider.fill('1')
    assert.match(await readout.textContent(), /Time 1\nA · Signal 3\nB · No sample/)
    const first = await pictures()
    assert.notEqual(first[0], idle[0])
    assert.equal(first[1], idle[1])
    await slider.fill('4')
    assert.match(await readout.textContent(), /Time 4\nA · No sample\nB · Signal 8 · Range 7–9/)
    const last = await pictures()
    assert.equal(last[0], idle[0])
    assert.notEqual(last[1], idle[1])
    assert.equal(await slider.getAttribute('aria-valuetext'), await readout.textContent())
  })

  await t.test('repeated x coordinates remain selectable in scatter panels', async () => {
    const spec = structuredClone(shared)
    spec.mode = 'scatter'
    spec.panels[1].series[0].points.push([0, 6])
    await mount(pageWith(noteFigureMarkdown(spec)))
    await tab.locator('.nl-plot-explore summary').click()
    assert.equal(await slider.getAttribute('max'), '5')
    await slider.fill('1')
    assert.match(await readout.textContent(), /Time 0\nA · No sample\nB · Signal 6/)
  })

  await t.test('small nonzero values and error bounds retain scientific notation', async () => {
    await mount(pageWith(noteFigureMarkdown({ ...axes, series: [
      { label: 'Error', points: [[0, 1e-14], [1, 5e-14, 4e-14, 6e-14], [2, 9e-14]] },
    ] })))
    await slider.fill('1')
    assert.match(await readout.textContent(), /Time 1 · Signal 5E-14 · Range 4E-14–6E-14/)
  })

  await t.test('the PNG used for PDF export includes the colored strokes inside both legend keys', async () => {
    await mount(pageWith(noteFigureMarkdown({ ...axes, series: [
      { label: 'Baseline', tone: 'blue', points: [[0, 2], [1, 7]] },
      { label: 'Treatment', tone: 'teal', stroke: 'dashed', points: [[0, 1], [1, 4]] },
    ] })))
    const strokes = await tab.evaluate(async () => {
      const image = await createImageBitmap(await editor.exportPage())
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      image.close()
      const sheet = document.querySelector('.nl-paper-sheet').getBoundingClientRect()
      const scale = canvas.width / sheet.width
      return [...document.querySelectorAll('.nl-plot-key')].map(key => {
        const box = key.getBoundingClientRect()
        const rgb = getComputedStyle(key).borderTopColor.match(/\d+/g).map(Number)
        const { data } = ctx.getImageData((box.left - sheet.left) * scale, (box.top - sheet.top) * scale,
          Math.ceil(box.width * scale), Math.ceil(box.height * scale))
        return data.some((_, i) => i % 4 === 0 && rgb.every((v, c) => data[i + c] === v))
      })
    })
    assert.deepEqual(strokes, [true, true])
  })

  await t.test('a 30,000-character JSON fence and long prose are measured without clipping', async () => {
    const spec = JSON.stringify(shared).padEnd(FIGURE_JSON_LIMIT)
    const fence = ['```note-figure', spec, '```'].join('\n')
    await mount(pageWith(fence + '\n\n' + '长'.repeat(40_000 - fence.length - 2)))
    assert.equal(await tab.locator('.nl-plot-panel').count(), 2)
    const { review, partCount } = await tab.evaluate(() => editor.reviewPage({ image: false }))
    assert.equal(review.issueCount, 0)
    assert.ok(partCount > 6)
  })

  await t.test('live theme switches redraw charts and offscreen reviews leave no listeners behind', async () => {
    const result = await tab.evaluate(async page => {
      editor.destroy()
      const events = new Set()
      const observers = new Set()
      const match = window.matchMedia.bind(window)
      window.matchMedia = query => {
        const media = match(query)
        if (query.includes('prefers-color-scheme')) {
          const add = media.addEventListener.bind(media), remove = media.removeEventListener.bind(media)
          media.addEventListener = (type, fn) => { events.add(fn); add(type, fn) }
          media.removeEventListener = (type, fn) => { events.delete(fn); remove(type, fn) }
        }
        return media
      }
      window.MutationObserver = class extends MutationObserver {
        observe(node, options) {
          if (node === document.documentElement) observers.add(this)
          super.observe(node, options)
        }
        disconnect() { observers.delete(this); super.disconnect() }
      }
      const counts = () => [events.size, observers.size]
      const live = Notes.mountPaper(document.querySelector('#root'), { page, editable: false })
      const palette = () => document.querySelector('.nl-note-figure').style.getPropertyValue('--nl-viz-blue')
      const light = palette()
      document.documentElement.dataset.theme = 'dark'
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const dark = palette()
      live.setPage(structuredClone(page))
      const open = counts()
      live.destroy()
      const closed = counts()
      for (let i = 0; i < 3; i++) await Notes.reviewPaperPage(document, page, { image: false, viewportWidth: 420 })
      await Notes.exportPaperPage(document, page)
      return { light, dark, open, closed, afterExport: counts() }
    }, pageWith(noteFigureMarkdown(shared)))
    assert.ok(result.light && result.dark && result.light !== result.dark)
    assert.deepEqual(result.open, [1, 1])
    assert.deepEqual(result.closed, [0, 0])
    assert.deepEqual(result.afterExport, [0, 0])
  })
})
