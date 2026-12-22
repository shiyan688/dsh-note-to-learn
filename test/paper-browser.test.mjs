import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
import { PDFDocument } from 'pdf-lib'
import { chromium } from 'playwright-core'
import { registerNoteRoutes } from '../lib/index.js'
import { createNotePreviews, renderNotePreview } from '../lib/note-previews.js'
import { registerNoteTools } from '../lib/note-tools.js'
import { createStore } from '../lib/store.js'

const executablePath = process.env.DSH_NOTE_TEST_BROWSER
const root = fileURLToPath(new URL('..', import.meta.url))
const sessionId = 'layout-regression-session'

function savedPage() {
  const explanation = 'The probability of the observed result depends on each draw and on how the sample space is defined. '.repeat(5).trim()
  const steps = Array.from({ length: 6 }, (_, index) => `${index + 1}. ${explanation}`).join('\n')
  const table = '| Method | Explanation | Notes |\n|---|---|---|\n' +
    Array.from({ length: 5 }, (_, index) => `| Method ${index + 1} | ${explanation} | Example |`).join('\n')
  const checklist = Array.from({ length: 6 }, (_, index) => `- [${index % 2 ? 'x' : ' '}] ${explanation}`).join('\n')
  const bodies = [
    ['# Joint distributions\n\n$\\badMacro{P(A)}$ and \\(x^2\n\n## A worked example\n\n' + ('> ' + explanation + '\n\n').repeat(5) +
      '    mean = sum(samples) / len(samples)\n    print(mean)\n\n' + steps, undefined],
    ['## Derivation\n\n' + steps, 'steps'],
    ['## Review checklist\n\n' + checklist, 'checklist'],
    ['## Comparison\n\n' + table, 'comparison'],
    ['## Compare the models\n\n' + table + '\n\n## 待办\n\n' + checklist, 'auto'],
    ['## 結果\n\n' + explanation.repeat(3), undefined],
    ['## Last visible block\n\nThe last line remains reachable.', undefined],
  ]
  const positions = [[38, 746], [808, 458], [1290, 266], [1580, 242], [1846, 218], [2088, 218], [2330, 218]]
  return { id: 'legacy-page', sectionId: 'section', title: 'Page before the fix', width: 820, height: 2608, strokes: [],
    blocks: positions.map(([y, height], index) => {
      const [markdown, layout] = bodies[index]
      return { id: 'block-' + index, kind: 'text', x: 38, y, width: 744, height, text: markdown, markdown,
        ...(layout ? { layout } : {}), ...(index === 0 ? { originalText: explanation.repeat(5) } : {}) }
    }) }
}

test('a saved seven-block page grows at 100% and 125%, and the Agent can inspect a fresh render after editing',
  { skip: !executablePath, timeout: 45_000 }, async t => {
    const directory = await mkdtemp(join(root, '.note-browser-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const cwd = join(directory, 'project')
    const notes = createStore({ dataDir: directory })
    const previews = createNotePreviews()
    t.after(() => previews.clear())
    const original = savedPage()
    await notes.write(cwd, { expectedRevision: 0, state: {
      notebooks: [{ id: 'book', title: 'Notes' }],
      sections: [{ id: 'section', title: 'General', notebookId: 'book', kind: 'section' }],
      pages: [original],
    } })
    const backup = await notes.backup(cwd)
    await notes.restoreBackup(cwd, { expectedRevision: 1, backup })
    const { revision, state } = await notes.read(cwd)
    assert.deepEqual(state.pages[0], original)
    assert.ok((await notes.history(cwd, original.id)).length > 0)

    const routes = new Map()
    registerNoteRoutes({ register(route) { routes.set(route.path, route) } }, notes, console, previews)
    const server = createServer(async (request, response) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const route = routes.get(url.pathname)
      if (route) {
        const forwarded = await route.fetch(new Request(url, {
          method: request.method, headers: request.headers,
          ...(request.method === 'POST' ? { body: Readable.toWeb(request), duplex: 'half' } : {}),
        }))
        response.writeHead(forwarded.status, Object.fromEntries(forwarded.headers))
        response.end(Buffer.from(await forwarded.arrayBuffer()))
      } else {
        response.writeHead(200, { 'content-type': 'text/html' })
        response.end('<!doctype html><div id="paper" style="width:100%;height:700px;display:flex;flex-direction:column"></div>')
      }
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => { server.closeAllConnections(); server.close() })
    const browser = await chromium.launch({ executablePath, headless: true })
    t.after(() => browser.close())
    const tab = await browser.newPage({ viewport: { width: 1250, height: 800 } })
    const bundle = await build({
      stdin: { contents: 'export { mountPaper } from "./lib/paper.js"; export { connectNotePreviews, createPreviewViewport } from "./lib/note-preview-client.js";',
        resolveDir: root },
      bundle: true, format: 'iife', globalName: 'TestNotes', platform: 'browser', write: false,
    })
    await tab.goto(`http://127.0.0.1:${server.address().port}/`)
    const css = await readFile(join(root, 'lib', 'paper.css'), 'utf8')
    await tab.addStyleTag({ content: css })
    await tab.addScriptTag({ content: bundle.outputFiles[0].text })
    await tab.evaluate(({ original, sessionId, css }) => {
      const root = document.querySelector('#paper')
      root.className = 'ntl-paper-root'
      root.dataset.ntlPage = original.id
      window.paper = TestNotes.mountPaper(root, { page: original })
      const viewport = TestNotes.createPreviewViewport(document)
      viewport.observe(sessionId, document.body)
      window.testViewport = viewport
      TestNotes.connectNotePreviews(document, { getSnapshot: () => sessionId, subscribe: () => () => {} }, css, viewport)
    }, { original, sessionId, css })
    for (const zoom of ['100%', '125%']) {
      const layout = await tab.evaluate(async zoom => {
        document.body.style.zoom = zoom
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const sheet = document.querySelector('.nl-paper-sheet')
        const viewport = document.querySelector('.nl-paper-viewport')
        const blocks = Array.from(sheet.querySelectorAll('.nl-paper-block'))
        const boxes = blocks.map(block => {
          const { top, bottom, height } = block.getBoundingClientRect()
          const fits = Array.from(block.querySelectorAll('table, ol, input')).every(node =>
            node.getBoundingClientRect().bottom <= bottom)
          const headers = Array.from(block.querySelectorAll('th')).every(node => {
            const height = node.getBoundingClientRect().height
            return height < 2 * parseFloat(getComputedStyle(node).lineHeight) * parseFloat(zoom) / 100
          })
          return { top, bottom, height, contentFits: fits && headers }
        })
        const sheetBottom = sheet.getBoundingClientRect().bottom
        viewport.scrollTop = viewport.scrollHeight
        return { boxes, sheetBottom,
          lastVisible: blocks.at(-1).getBoundingClientRect().bottom <= viewport.getBoundingClientRect().bottom }
      }, zoom)
      assert.equal(layout.boxes.length, 7)
      assert.ok(layout.boxes[0].height > original.blocks[0].height * (zoom === '125%' ? 1.25 : 1))
      for (let index = 1; index < layout.boxes.length; index++) {
        assert.ok(layout.boxes[index].top >= layout.boxes[index - 1].bottom, `Blocks ${index - 1}/${index} overlap at ${zoom}`)
      }
      assert.ok(layout.boxes.every(box => box.contentFits))
      assert.ok(layout.sheetBottom >= layout.boxes.at(-1).bottom)
      assert.ok(layout.lastVisible, `The last block is outside the viewport at ${zoom}`)
    }

    const secondY = await tab.locator('[data-id="block-1"]').evaluate(block => block.offsetTop)
    await tab.locator('[data-id="block-0"] details').evaluate(details => { details.open = true })
    await tab.waitForFunction(y => document.querySelector('[data-id="block-1"]').offsetTop > y, secondY)
    await tab.locator('[data-id="block-0"] details').evaluate(details => { details.open = false })
    await tab.waitForFunction(y => document.querySelector('[data-id="block-1"]').offsetTop === y, secondY)
    await tab.evaluate(() => { document.body.style.zoom = '100%' })

    const captures = []
    const attachmentStore = {
      imageLimits: { maxImageBytes: 16_000_000, maxMessageImageBytes: 16_000_000, mediaTypes: ['image/png'] },
      async saveImage({ data, mediaType }) {
        assert.deepEqual([...data.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
        assert.equal(mediaType, 'image/png')
        captures.push(data)
        const storedType = captures.length === 2 ? 'image/webp' : mediaType
        return { attachmentId: 'preview-' + captures.length, mediaType: storedType, bytes: data.length,
          width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
      },
    }
    const services = { attachments: attachmentStore, llm: { resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }) } }
    const tools = new Map()
    registerNoteTools({ register(tool) { tools.set(tool.name, tool) } }, notes,
      (page, exec, options) => renderNotePreview(page, exec, key => services[key], previews, options))
    const exec = {
      agent: { session: { header: { id: sessionId, cwd } }, options: { provider: 'test', model: 'vision-test' } },
      signal: new AbortController().signal,
    }
    const review = { pageId: original.id, preview: true }
    const responsive = await tab.evaluate(async ({ original, sessionId }) => {
      document.body.style.zoom = '100%'
      const root = document.querySelector('#paper')
      const originalData = JSON.stringify(window.paper.getPage())
      window.paper.setEditing(false)
      const measures = []
      for (const width of [420, 360]) {
        root.style.width = width + 'px'
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const sheet = root.querySelector('.nl-paper-sheet')
        const paper = root.querySelector('.nl-paper-viewport')
        measures.push({ view: paper.clientWidth, sheet: sheet.offsetWidth, live: window.testViewport.get(sessionId, original.id).viewportWidth,
          scale: sheet.getBoundingClientRect().width / sheet.offsetWidth, overflow: paper.scrollWidth - paper.clientWidth })
      }
      root.hidden = true
      const last = window.testViewport.get(sessionId, original.id)
      const fallback = window.testViewport.get('another-session', original.id)
      root.hidden = false
      window.paper.setEditing(true)
      const fixedWidth = root.querySelector('.nl-paper-sheet').offsetWidth
      const unchanged = JSON.stringify(window.paper.getPage()) === originalData
      window.paper.setEditing(false)
      const long = '$$' + Array.from({ length: 35 }, (_, i) => 'x_{' + i + '}').join('+') + '=42$$'
      window.paper.setPage({ ...original, blocks: [{ ...original.blocks[0], markdown: long, text: long, placement: 'flow' }] })
      const equation = root.querySelector('.nl-paper-display-math')
      equation.scrollLeft = equation.scrollWidth
      const lastNumber = [...equation.querySelectorAll('mn')].at(-1)
      const localScroll = equation.scrollLeft > 0 && equation.tabIndex === 0 && lastNumber.textContent === '42' &&
        lastNumber.getBoundingClientRect().right <= equation.getBoundingClientRect().right + 2 &&
        root.querySelector('.nl-paper-viewport').scrollLeft === 0
      window.paper.setPage(original)
      return { measures, last, fallback, fixedWidth, unchanged, localScroll }
    }, { original, sessionId })
    assert.deepEqual(responsive.measures.map(m => m.live), [420, 360])
    assert.ok(responsive.measures.every(m => m.sheet === m.view && m.scale === 1 && m.overflow <= 1))
    assert.equal(responsive.last.viewportSource, 'last-note')
    assert.equal(responsive.last.viewportWidth, 360)
    assert.equal(responsive.fallback.viewportSource, 'fallback')
    assert.equal(responsive.fixedWidth, 820)
    assert.ok(responsive.unchanged)
    assert.ok(responsive.localScroll, 'Only the equation scrolls and its final term can be reached.')
    const read = tools.get('note_read')
    const first = await read.execute(review, exec)
    assert.equal(first.preview.revision, revision)
    assert.equal(first.preview.status, 'ready', first.preview.message)
    assert.equal(first.preview.part, 1)
    assert.equal(first.preview.viewportWidth, 360)
    assert.equal(first.preview.viewportSource, 'visible-note')
    assert.equal(first.preview.renderedWidth, responsive.measures[1].sheet)
    assert.ok(first.preview.partCount > 1)
    assert.deepEqual(first.preview.review.issues.map(({ kind, blockId }) => [kind, blockId]),
      [['formula_error', 'block-0'], ['math_delimiter', 'block-0']])
    assert.equal(read.output.render(review, first).at(-1).type, 'image')
    const editTool = tools.get('note_edit')
    const edit = await editTool.execute({ pageId: original.id, mode: 'replace_text',
      blockId: first.blocks[0].blockId, expectedBlockVersion: first.blocks[0].blockVersion,
      markdown: '## Verified shorter version\n\nAn edited explanation with $P(AA)=\\frac{1}{4}$.', layout: 'steps',
    }, exec)
    assert.match(edit.nextStep, /note_read with preview: true/)
    assert.equal(edit.preview.status, 'ready', edit.preview.message)
    assert.equal(edit.preview.revision, edit.revision)
    assert.equal(edit.preview.review.renderedFormulas, 1)
    assert.equal(edit.preview.review.issueCount, 0)
    assert.equal(edit.preview.attachment.mediaType, 'image/webp')
    assert.equal(edit.preview.attachment.name, 'note-preview.webp')
    assert.equal(editTool.output.render({}, edit).at(-1).attachment.mediaType, 'image/webp')
    assert.notDeepEqual(captures[0], captures[1])
    const second = await read.execute({ ...review, previewPart: 2 }, exec)
    assert.equal(second.preview.revision, edit.revision)
    assert.equal(second.preview.status, 'ready', second.preview.message)
    assert.equal(second.preview.part, 2)
    assert.notDeepEqual(captures[1], captures[2])
    services.llm.resolveModelInfo = async () => ({ inputModalities: ['text'] })
    const unavailable = await read.execute(review, exec)
    assert.equal(unavailable.preview.status, 'unavailable')
    assert.match(unavailable.preview.message, /does not accept images/)
    assert.equal(unavailable.preview.review.renderedFormulas, 1)
    assert.equal(read.output.render(review, unavailable).length, 1)
    if (process.env.DSH_NOTE_TEST_SCREENSHOTS) {
      const screenshots = process.env.DSH_NOTE_TEST_SCREENSHOTS
      await writeFile(join(screenshots, 'note-layout-preview.png'), captures[0])
      await writeFile(join(screenshots, 'note-layout-after-review.png'), captures[1])
    }
  })

test('the notebook opens read-only, sends selections to AI, and saves only explicit manual edits',
  { skip: !executablePath, timeout: 45_000 }, async t => {
    const directory = await mkdtemp(join(root, '.note-mode-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const cwd = join(directory, 'project')
    const notes = createStore({ dataDir: directory })
    const markdown = '## A formula\n\nA value $x^2$.'
    const plain = { id: 'prose', kind: 'text', x: 38, y: 38, width: 744, height: 90,
      text: 'Select this prose. Saved task', html: '<p>Select this prose.</p><p><input type="checkbox" checked> Saved task</p>' }
    const source = { id: 'source', kind: 'text', x: 38, y: 160, width: 744, height: 140, text: markdown, markdown }
    const card = { id: 'cards', kind: 'card', x: 38, y: 325, width: 640, height: 395,
      card: { type: 'two-card', rule: 'without-replacement', summary: 'A kept observation.' } }
    const page = { id: 'reading', sectionId: 'section', title: 'Reading sample', width: 820, height: 1300,
      strokes: [], blocks: [plain, source, card] }
    const blankPage = { ...page, blocks: [] }
    await notes.write(cwd, { expectedRevision: 0, state: {
      notebooks: [{ id: 'book', title: 'Notes' }, { id: 'other-book', title: 'Other notes' }],
      sections: [
        { id: 'section', notebookId: 'book', title: 'General', kind: 'section' },
        { id: 'group', notebookId: 'book', title: 'More', kind: 'group' },
        { id: 'empty-section', notebookId: 'book', title: 'Empty', kind: 'section' },
        { id: 'nested-section', notebookId: 'book', parentId: 'group', title: 'Further reading', kind: 'section' },
        { id: 'other-section', notebookId: 'other-book', title: 'Outside', kind: 'section' },
        { id: 'appendix', notebookId: 'book', title: 'Appendix', kind: 'section' },
      ],
      pages: [
        page,
        { ...blankPage, id: 'next', title: 'Next page' },
        { ...blankPage, id: 'child', parentId: page.id, title: 'Child page' },
        { ...blankPage, id: 'deleted', title: 'Deleted page', deletedAt: '2026-11-01T00:00:00Z' },
        { ...blankPage, id: 'further', sectionId: 'nested-section', title: 'Related work' },
        { ...blankPage, id: 'outside', sectionId: 'other-section', title: 'Outside this book' },
        { ...blankPage, id: 'last', sectionId: 'appendix', title: 'Last page' },
      ],
    } })
    const browser = await chromium.launch({ executablePath, headless: true })
    t.after(() => browser.close())
    const tab = await browser.newPage({ viewport: { width: 570, height: 780 } })
    const origin = 'http://localhost'
    await tab.route(origin + '/', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><body style="margin:0"><main style="height:100vh"></main></body>',
    }))
    let beforeWrite
    await tab.exposeFunction('noteRequest', async (workspace, route, { query, json } = {}) => {
      assert.equal(workspace, cwd)
      if (route === 'state') return notes.read(cwd, query)
      assert.equal(route, 'write')
      const hook = beforeWrite
      beforeWrite = undefined
      await hook?.()
      try { return await notes.write(cwd, json) } catch (error) {
        if (error.code === 'revision_conflict') return { status: 409 }
        throw error
      }
    })
    await tab.goto(origin)
    for (const css of ['client.css', 'paper.css', 'focus-reading.css']) {
      await tab.addStyleTag({ content: await readFile(join(root, 'lib', css), 'utf8') })
    }
    const bundle = await build({
      stdin: { contents: 'export { mountNotebook } from "./lib/notebook-view.js"; export { createLibrary } from "./lib/library-client.js"; export { setLanguage } from "./lib/i18n.js";',
        resolveDir: root },
      bundle: true, format: 'iife', globalName: 'TestNotes', platform: 'browser', write: false,
    })
    await tab.addScriptTag({ content: bundle.outputFiles[0].text })
    await tab.evaluate(({ cwd, pageId }) => {
      TestNotes.setLanguage('en')
      const library = TestNotes.createLibrary(cwd, async (...args) => {
        const reply = await window.noteRequest(...args)
        if (reply.status === 409) throw Object.assign(new Error('Concurrent write'), { status: 409 })
        return reply
      })
      const subscribers = new Set()
      let pending = []
      window.modeTest = { library, clips: [], queue(text) {
        pending = [{ kind: 'text', text }]
        subscribers.forEach(listener => listener())
      } }
      TestNotes.mountNotebook(document.querySelector('main'), {
        library, startupPageId: pageId, getPending: () => pending,
        focusControl: Object.assign(document.createElement('button'), { className: 'ntl-focus-toggle', textContent: 'Enter focus mode' }),
        setPending(items) { pending = items; subscribers.forEach(listener => listener()) },
        subscribePending(listener) { subscribers.add(listener); return () => subscribers.delete(listener) },
        preview(materials) {
          window.modeTest.clips.push(...materials.map(({ text, kind, noteTarget, blob }) =>
            ({ text, kind, noteTarget, imageType: blob?.type })))
        },
      })
    }, { cwd, pageId: page.id })

    const edit = tab.getByRole('button', { name: 'Edit note', exact: true })
    const done = tab.getByRole('button', { name: 'Finish editing' })
    const ask = tab.getByRole('button', { name: 'Ask AI about selection' })
    const lasso = tab.getByRole('button', { name: 'Lasso', exact: true })
    const prose = tab.locator('[data-id="prose"] .nl-paper-edit')
    await edit.waitFor()
    assert.ok(await tab.locator('.ntl-workspace-bar').evaluate(bar => {
      const row = bar.getBoundingClientRect()
      const nodes = [...bar.querySelectorAll('.ntl-mode-toggle, .nl-paper-ask, .ntl-icon-button')]
      return nodes.length === 3 && row.height <= 46 && nodes.every(node => {
        const box = node.getBoundingClientRect()
        return box.top >= row.top && box.bottom <= row.bottom
      })
    }))
    assert.equal(await tab.locator('.nl-paper[data-mode="read"]').count(), 1)
    assert.equal(await tab.locator('.nl-paper [contenteditable="true"], .nl-paper textarea, .nl-paper-move').count(), 0)
    assert.ok(await prose.locator('input').isDisabled())
    await prose.click()
    await ask.focus()
    await tab.keyboard.press('Delete')
    assert.equal(await prose.count(), 1)
    await prose.locator('p').first().evaluate(p => {
      const range = document.createRange()
      range.selectNodeContents(p)
      window.getSelection().removeAllRanges()
      window.getSelection().addRange(range)
    })
    await ask.click()
    assert.deepEqual(await tab.evaluate(() => window.modeTest.clips[0]), {
      kind: 'text', text: 'Select this prose.', noteTarget: { pageId: page.id, blockId: plain.id }, imageType: undefined,
    })

    await lasso.click()
    const box = await tab.locator('.nl-paper-sheet').boundingBox()
    await tab.mouse.move(box.x + 40, box.y + 40)
    await tab.mouse.down()
    await tab.mouse.move(box.x + 200, box.y + 40)
    await tab.mouse.move(box.x + 200, box.y + 100)
    await tab.mouse.move(box.x + 40, box.y + 100)
    await tab.mouse.up()
    await ask.click()
    await tab.waitForFunction(() => window.modeTest.clips.length === 2)
    assert.deepEqual(await tab.evaluate(() => window.modeTest.clips[1]), {
      kind: 'image', text: undefined, noteTarget: { pageId: page.id }, imageType: 'image/png',
    })
    await lasso.click()

    await tab.getByRole('button', { name: 'Independent draws' }).click()
    assert.deepEqual(await tab.locator('.nl-card-percent').allTextContents(), ['25%', '25%', '25%', '25%'])
    assert.equal((await notes.read(cwd)).state.pages[0].blocks[2].card.rule, 'without-replacement')
    await tab.evaluate(() => window.modeTest.queue('An excerpt to place later.'))
    assert.equal(await tab.getByRole('button', { name: 'Append to page' }).count(), 0)
    await prose.click()
    assert.equal((await notes.read(cwd)).revision, 1)
    await tab.locator('.ntl-placement').getByRole('button', { name: 'Cancel' }).click()

    const tools = new Map()
    registerNoteTools({ register(tool) { tools.set(tool.name, tool) } }, notes)
    const exec = { agent: { session: { header: { cwd } } } }
    const args = { pageId: page.id, blockId: source.id }
    const original = await tools.get('note_read').execute(args, exec)
    await tools.get('note_edit').execute({ ...args, mode: 'replace_text',
      expectedBlockVersion: original.blocks[0].blockVersion, markdown: '## Updated by the agent\n\nA value $x^3$.', preview: false,
    }, exec)
    await tab.evaluate(() => window.modeTest.library.refresh())
    await tab.getByRole('heading', { name: 'Updated by the agent' }).waitFor()
    assert.equal(await tab.locator('.nl-paper[data-mode="read"] math').count(), 1)

    await edit.click()
    assert.equal(await tab.locator('.nl-paper[data-mode="edit"]').count(), 1)
    assert.ok(await tab.getByRole('button', { name: 'Pen', exact: true }).isVisible())
    const markdownToggle = tab.getByRole('button', { name: 'Edit Markdown' })
    await markdownToggle.click()
    await tab.locator('.nl-paper-markdown-source').fill('## Manually edited\n\nA value $x^4$.')
    await done.click()
    await tab.getByRole('heading', { name: 'Manually edited' }).waitFor()
    await tab.waitForFunction(() => document.querySelector('.ntl-status').dataset.state === 'saved')
    assert.equal((await notes.read(cwd)).state.pages[0].blocks[1].markdown, '## Manually edited\n\nA value $x^4$.')
    assert.equal(await tab.locator('.nl-paper[data-mode="read"] .nl-paper-markdown-source').count(), 0)

    const footer = tab.locator('.ntl-workspace-footer')
    const pageTurns = footer.getByRole('navigation', { name: 'Reading navigation' })
    const previous = pageTurns.getByRole('button', { name: 'Previous page', exact: true })
    const next = pageTurns.getByRole('button', { name: 'Next page', exact: true })
    const sharesFooterRow = () => footer.evaluate(footer => {
      const centers = ['.ntl-status', '.ntl-page-turns', '.nl-paper-zoom'].map(selector => {
        const { top, height } = footer.querySelector(selector).getBoundingClientRect()
        return top + height / 2
      })
      return Math.max(...centers) - Math.min(...centers) < 2
    })
    const toggleDirectory = tab.getByRole('button', { name: 'Toggle notebook navigation' })
    assert.ok(await sharesFooterRow())
    assert.doesNotMatch(await next.innerText(), /Child page/)
    await tab.setViewportSize({ width: 320, height: 780 })
    await next.locator('.ntl-page-turn-text').waitFor({ state: 'hidden' })
    assert.ok(await next.isVisible())
    assert.ok(await sharesFooterRow())
    await toggleDirectory.click()
    assert.equal(await pageTurns.count(), 0)
    await toggleDirectory.click()
    await pageTurns.waitFor()
    await tab.setViewportSize({ width: 570, height: 780 })
    assert.ok(await previous.isDisabled())
    const beforeNavigation = (await notes.read(cwd)).revision
    const viewport = tab.locator('.nl-paper-viewport')
    await tab.waitForFunction(() => {
      const viewport = document.querySelector('.nl-paper-viewport')
      return viewport.scrollHeight > viewport.clientHeight
    }, null, { timeout: 3000 })
    await viewport.evaluate(element => { element.scrollTop = element.scrollHeight })
    assert.ok(await viewport.evaluate(element => element.scrollTop > 0))
    for (const target of ['Child page', 'Next page', 'Related work', 'Last page']) {
      assert.equal(await next.getAttribute('title'), target)
      await next.click()
      const title = tab.locator('.ntl-pagebar h2')
      assert.equal(await title.innerText(), target)
      assert.ok(await title.evaluate(element => document.activeElement === element))
      assert.equal(await viewport.evaluate(element => element.scrollTop), 0)
    }
    assert.ok(await next.isDisabled())
    for (const target of ['Related work', 'Next page', 'Child page', 'Reading sample']) {
      await previous.click()
      assert.equal(await tab.locator('.ntl-pagebar h2').innerText(), target)
    }
    assert.ok(await previous.isDisabled())
    assert.equal((await notes.read(cwd)).revision, beforeNavigation)

    await edit.click()
    assert.equal(await pageTurns.count(), 0)
    await toggleDirectory.click()
    await tab.getByRole('navigation', { name: 'Notebook navigation' }).getByRole('button', { name: 'Next page', exact: true }).click()
    assert.ok(await edit.isVisible())
    assert.equal(await tab.locator('.nl-paper[data-mode="read"]').count(), 1)

    await t.test('an empty section and the narrow reading toolbar both import local files', async imports => {
      tab.setDefaultTimeout(4000)
      const toolbar = tab.locator('.ntl-workspace-bar')
      const importFile = toolbar.getByRole('button', { name: 'Import file', exact: true })
      await tab.setViewportSize({ width: 320, height: 780 })
      assert.equal(await importFile.innerText(), 'Import')
      assert.ok(await toolbar.evaluate(bar => {
        const box = bar.getBoundingClientRect()
        return [...bar.querySelectorAll('button, summary')].filter(node => node.checkVisibility()).every(node => {
          const bounds = node.getBoundingClientRect()
          return bounds.left >= box.left && bounds.right <= box.right
        })
      }))
      await toggleDirectory.click()
      await tab.getByRole('button', { name: 'Empty', exact: true }).click()
      await toggleDirectory.click()
      const emptyImport = tab.locator('.ntl-empty').getByRole('button', { name: 'Import file', exact: true })
      async function pick(button) {
        const [chooser] = await Promise.all([tab.waitForEvent('filechooser'), button.click()])
        return chooser
      }
      const chooseMarkdown = await pick(emptyImport)
      assert.equal(await chooseMarkdown.isMultiple(), true)
      const accept = await chooseMarkdown.element().getAttribute('accept')
      assert.ok(['.pdf', '.md', '.markdown', '.txt'].every(ext => accept.split(',').includes(ext)))
      await chooseMarkdown.setFiles({ name: 'study.MARKDOWN', mimeType: 'text/plain', buffer: Buffer.from('# Import sample\n\n| A | B |\n|---|---|\n| One | Two |') })
      await tab.locator('.ntl-pagebar').getByRole('heading', { name: 'Import sample' }).waitFor()
      await tab.locator('.nl-paper table').waitFor()
      const source = '  # Literal title\n**原文**\n<tag>\n'
      const chooseText = await pick(importFile)
      await chooseText.setFiles({ name: '测量.TXT', mimeType: 'text/plain', buffer: Buffer.from('\uFEFF'+source.replaceAll('\n', '\r\n'), 'utf16le') })
      await tab.locator('.ntl-pagebar').getByRole('heading', { name: '测量' }).waitFor()
      assert.equal(await tab.locator('.nl-paper-edit').textContent(), source)
      await tab.locator('.ntl-status[data-state="saved"]').waitFor()
      const after = await notes.read(cwd)
      assert.deepEqual(after.state.pages.slice(-2).map(page => page.sectionId), ['empty-section', 'empty-section'])
      assert.equal(after.state.pages.at(-1).blocks[0].text, source)
      const unsupported = await pick(importFile)
      await unsupported.setFiles({ name: 'archive.zip', mimeType: 'application/zip', buffer: Buffer.from([0x50,0x4b]) })
      await tab.getByRole('alert').filter({ hasText: 'Choose a PDF, Markdown or TXT file.' }).waitFor()
      const cancelled = await pick(importFile)
      await cancelled.element().dispatchEvent('cancel')
      assert.equal((await notes.read(cwd)).revision, after.revision)
      assert.ok(await importFile.isEnabled())

      const pdf = await PDFDocument.create()
      pdf.addPage([440, 600])
      pdf.addPage([540, 700])
      const pdfBytes = Buffer.from(await pdf.save())
      await tab.route('**/asset?file=build/pdf.worker.min.mjs', route => route.fulfill({
        contentType: 'text/javascript', path: join(root, 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
      }))
      const mixed = await pick(importFile)
      await mixed.setFiles([
        { name: 'chapter.MD', mimeType: 'text/plain', buffer: Buffer.from('# Study notes\n\nInline $x^2$.\n\n| A | B |\n|---|---|\n| 1 | 2 |') },
        { name: 'example.PDF', mimeType: 'application/pdf', buffer: pdfBytes },
        { name: 'windows.txt', mimeType: 'text/plain', buffer: Buffer.from([0xd6, 0xd0, 0xce, 0xc4]) },
      ])
      await tab.getByRole('heading', { name: 'Study notes' }).waitFor({ timeout: 6500 })
      await tab.locator('.nl-paper table').waitFor({ timeout: 2000 })
      await tab.locator('.nl-paper .katex').first().waitFor({ timeout: 2000 })
      await tab.locator('.ntl-status[data-state="saved"]').waitFor()
      const batch = await notes.read(cwd)
      const added = batch.state.pages.slice(-4)
      assert.equal(batch.revision, after.revision + 1)
      assert.deepEqual(added.map(p => p.title), ['Study notes', 'example · 1', 'example · 2', 'windows'])
      assert.ok(added.every(p => p.sectionId === 'empty-section'))
      assert.equal(added[1].background.collectionId, added[2].background.collectionId)
      assert.equal(added[2].background.source.page, 2)
      assert.equal(added[3].blocks[0].text, '中文')
      if (process.env.DSH_NOTE_TEST_SCREENSHOTS) {
        await tab.screenshot({path: join(process.env.DSH_NOTE_TEST_SCREENSHOTS, 'import-narrow.png')})
      }

      const bad = await pick(importFile)
      await bad.setFiles([
        { name: 'valid.md', mimeType: 'text/markdown', buffer: Buffer.from('Kept out of a failed batch') },
        { name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('broken') },
      ])
      await tab.getByRole('alert').filter({ hasText: 'broken.pdf' }).waitFor({ timeout: 5000 })
      assert.match(await tab.locator('.ntl-toast-error').innerText(), /PDF is complete/)
      assert.equal((await notes.read(cwd)).revision, batch.revision)

      await tab.route('https://example.test/book.pdf', async route => {
        await new Promise(resolve => setTimeout(resolve, 1200))
        await route.fulfill({ contentType: 'application/pdf', body: pdfBytes, headers: { 'Access-Control-Allow-Origin': '*' } }).catch(() => {})
      })
      await tab.locator('.ntl-page-menu > summary').click()
      await tab.getByRole('button', { name: 'Open online PDF' }).click()
      await tab.locator('dialog input').fill('https://example.test/book.pdf')
      await tab.locator('dialog .ntl-primary').click()
      const stop = tab.getByRole('button', { name: 'Cancel import' })
      await stop.waitFor({timeout: 2000})
      assert.ok(await importFile.isDisabled())
      await stop.click()
      await tab.locator('.ntl-status[data-state="saved"]').waitFor({timeout: 2000})
      assert.equal((await notes.read(cwd)).revision, batch.revision)

      await tab.evaluate(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File(['Plain text'], 'Dropped.txt'))
        const target = document.querySelector('.nl-paper-sheet')
        for (const type of ['dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
      })
      await tab.getByRole('heading', { name: 'Dropped' }).waitFor({timeout: 2000})
      await tab.locator('.ntl-status[data-state="saved"]').waitFor()
      const dropped = await notes.read(cwd)
      assert.equal(dropped.revision, batch.revision + 1)
      assert.equal(dropped.state.pages.at(-1).blocks[0].text, 'Plain text')

      await edit.click()
      await tab.evaluate(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File(['Attachment text'], 'attach.txt', {type:'text/plain'}))
        document.querySelector('.nl-paper-sheet').dispatchEvent(new DragEvent('drop', {
          dataTransfer, bubbles: true, cancelable: true, clientX: 80, clientY: 180,
        }))
      })
      await tab.waitForFunction(() => window.modeTest.library.data.pages.at(-1).blocks.some(block => block.kind === 'file'))
      await done.click()
      await tab.locator('.ntl-status[data-state="saved"]').waitFor()
      assert.equal((await notes.read(cwd)).state.pages.length, dropped.state.pages.length)

      await imports.test('a concurrent Agent page and the imported file are saved without a manual retry', async () => {
        const previous = await notes.read(cwd)
        const incoming = await pick(importFile)
        beforeWrite = () => tools.get('note_create').execute({ title: 'Agent page', markdown: 'New research', preview: false }, exec)
        await incoming.setFiles({ name: 'Local.txt', mimeType: 'text/plain', buffer: Buffer.from('Local work') })
        await tab.locator('.ntl-pagebar').getByRole('heading', { name: 'Local', exact: true }).waitFor()
        await tab.locator('.ntl-status[data-state="saved"]').waitFor({ timeout: 2500 })
        assert.equal(await tab.getByText('Concurrent write').count(), 0)
        const latest = await notes.read(cwd)
        assert.equal(latest.revision, previous.revision + 2)
        assert.deepEqual(latest.state.pages.slice(-2).map(p => p.title), ['Agent page', 'Local'])
      })
    })
  })

test('Agent note figures work alongside LaTeX and tables, and appear in exported previews',
  { skip: !executablePath, timeout: 45_000 }, async t => {
    const directory = await mkdtemp(join(root, '.note-browser-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const cwd = join(directory, 'project')
    const notes = createStore({ dataDir: directory })
    const tools = new Map()
    registerNoteTools({ register(tool) { tools.set(tool.name, tool) } }, notes)
    const create = tools.get('note_create')
    const examples = [...create.parameters.properties.markdown.description.matchAll(/```note-figure\n[\s\S]*?\n```/g)]
      .map(match => match[0])
    assert.equal(examples.length, 5)
    assert.match(create.description, /plan visuals before writing/)
    const markdown = [
      '## Why the sampling rule matters',
      'For independent draws, $P(AA)=P(A)^2$.',
      '| Rule | Probability of AA |\n| --- | --- |\n| Independent | $\\frac{1}{4}$ |',
      '$$\n\\begin{aligned} P(AA)&=P(A)^2\\\\&=\\frac{1}{4} \\end{aligned}\n$$',
      ...examples.slice(2),
      ...examples.slice(0, 2),
      '## Training trajectory\n\nValues change over time and should be plotted.',
    ].join('\n\n')
    const write = await create.execute({ title: 'Two draws', markdown, layout: 'auto' }, {
      agent: { session: { header: { cwd } } }, signal: new AbortController().signal,
    })
    assert.match(write.nextStep, /inspect the image/)
    const { state } = await notes.read(cwd)
    const page = state.pages[0]
    assert.equal(page.blocks[0].markdown, markdown)

    const browser = await chromium.launch({ executablePath, headless: true })
    t.after(() => browser.close())
    const tab = await browser.newPage({ viewport: { width: 570, height: 850 } })
    const bundle = await build({
      stdin: { contents: 'export { mountPaper, exportPaperPage } from "./lib/paper.js"; ' +
        'export { setLanguage } from "./lib/i18n.js"; ' +
        'export { exportPageMarkdown, importPageMarkdown } from "./lib/notebooks.js";', resolveDir: root },
      bundle: true, format: 'iife', globalName: 'TestNotes', platform: 'browser', write: false,
    })
    await tab.setContent('<!doctype html><div id="paper" style="width:100%;height:790px;display:flex;flex-direction:column"></div>')
    const css = await readFile(join(root, 'lib', 'paper.css'), 'utf8')
    await tab.addStyleTag({ content: css })
    await tab.addScriptTag({ content: bundle.outputFiles[0].text })
    await tab.evaluate(page => {
      TestNotes.setLanguage('en')
      window.paper = TestNotes.mountPaper(document.querySelector('#paper'), { page })
    }, page)

    assert.equal(await tab.locator('.nl-paper-markdown-preview math').count(), 3)
    assert.equal(await tab.locator('.katex-error').count(), 0)
    assert.equal(await tab.locator('td math').count(), 1)
    assert.equal(await tab.locator('math[display="block"] mtable').count(), 1)
    const diagram = tab.getByRole('figure', { name: 'Review a result', exact: true })
    assert.equal(await diagram.locator('.nl-diagram-level').count(), 3)
    const check = diagram.getByRole('button', { name: 'Check the evidence' })
    await check.click()
    assert.equal(await diagram.locator('.nl-diagram-connections').isVisible(), true)
    assert.match(await diagram.locator('.nl-diagram-connections').textContent(), /Pass → Save the result.*Revise → Revise the draft/)
    assert.equal(await check.getAttribute('aria-pressed'), 'true')
    const plot = tab.getByRole('figure', { name: 'Response over time' })
    await plot.getByRole('slider').fill('1')
    assert.match(await plot.locator('output').textContent(), /Time 1 s.*Response 38%.*31%–45%/)
    await plot.getByRole('button', { name: 'Condition B' }).press('Space')
    assert.match(await plot.locator('output').textContent(), /Condition B.*Response 22%/)
    await plot.getByRole('button', { name: 'Condition A' }).press('Space')
    const story = tab.getByRole('figure', { name: /同一信号，两种读法/ })
    assert.equal(await story.locator('.nl-plot-panel').count(), 2)
    assert.equal(await story.locator('.nl-plot-stat').count(), 2)
    await story.getByRole('button', { name: '差值' }).press('Space')
    assert.equal(await story.getByRole('button', { name: '差值' }).getAttribute('aria-pressed'), 'true')
    await story.locator('summary').click()
    assert.equal(await story.getByRole('slider').getAttribute('max'), '4')
    assert.match(await story.locator('output').textContent(), /差值 · 时间 0 s · 响应 0/)
    const painted = await tab.locator('canvas.nl-figure-canvas').evaluateAll(drawings => drawings.map(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      return pixels.some((channel, index) => index % 4 === 3 && channel > 0)
    }))
    assert.equal(painted.length, 10)
    assert.ok(painted.every(Boolean), 'The diagram, plot and six step branches must each draw real strokes')
    const review = await tab.evaluate(async css => {
      const { blob, review } = await window.paper.reviewPage({ css })
      const image = await createImageBitmap(blob)
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      image.close()
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      const plotted = data.some((color, offset) =>
        offset % 4 === 0 && color === 63 && data[offset + 1] === 116 && data[offset + 2] === 218)
      return { ...review, plotted }
    }, css)
    assert.equal(review.figures, 5)
    assert.equal(review.issueCount, 0)
    assert.equal(review.plotted, true)
    assert.equal(review.figureSuggestions[0].heading, 'Training trajectory')
    assert.equal(review.figureSuggestions[0].type, 'plot')
    const flow = tab.getByRole('figure', { name: 'Two draws', exact: true })
    assert.equal(await flow.getByRole('img').count(), 2)
    assert.equal(await flow.locator('.nl-figure-detail').isVisible(), false)
    const second = flow.getByRole('button', { name: 'Second draw' })
    await second.press('Space')
    assert.equal(await second.getAttribute('aria-pressed'), 'true')
    assert.equal(await flow.locator('.is-current .nl-flow-result').count(), 4)
    await flow.locator('summary').click()
    assert.equal(await flow.locator('.nl-figure-detail').isVisible(), true)
    assert.match(await flow.locator('.nl-figure-detail').textContent(), /does not change these probabilities/)

    const chart = tab.getByRole('figure', { name: 'Probability of AA and AB' })
    const barValues = chart.locator('.nl-figure-value')
    assert.deepEqual(await barValues.allTextContents(), ['0%', '50%'])
    const independent = chart.getByRole('button', { name: 'Independent draws' })
    await independent.press('Space')
    assert.equal(await independent.getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await barValues.allTextContents(), ['25%', '25%'])
    assert.deepEqual(await chart.locator('.nl-card-fill').evaluateAll(nodes => nodes.map(node => node.style.width)), ['25%', '25%'])
    assert.equal(await tab.evaluate(() => window.paper.getPage().blocks[0].markdown), markdown)

    const exported = await tab.evaluate(async page => {
      const [block] = page.blocks
      const barColor = getComputedStyle(document.querySelector('.nl-figure-graph .nl-card-fill')).backgroundColor
      const [red, green, blue] = barColor.match(/\d+/g).map(Number)
      const { markdown } = TestNotes.exportPageMarkdown({
        ...page, blocks: [{ ...block, markdown: block.markdown + '\n\nPress <kbd>Tab</kbd> to focus a step.' }],
      })
      const imported = TestNotes.importPageMarkdown(markdown, { id: 'round-trip', sectionId: page.sectionId })
      const bitmap = await createImageBitmap(await TestNotes.exportPaperPage(document, imported))
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let paintedBar = false, paintedPlot = false, paintedStep = false
      for (let offset = 0; offset < data.length; offset += 4) {
        if (data[offset] === red && data[offset + 1] === green && data[offset + 2] === blue) {
          paintedBar = true
        }
        if (data[offset] === 63 && data[offset + 1] === 116 && data[offset + 2] === 218) {
          paintedPlot = true
        }
        if (data[offset] === 30 && data[offset + 1] === 154 && data[offset + 2] === 136) paintedStep = true
      }
      return { markdown: imported.blocks[0].markdown, paintedBar, paintedPlot, paintedStep }
    }, page)
    assert.ok(exported.paintedBar, 'The preview includes the bar, not just its text label.')
    assert.ok(exported.paintedPlot, 'The export includes the plotted data.')
    assert.ok(exported.paintedStep, 'The export includes the step diagrams and their result cells.')
    assert.ok(examples.every(example => exported.markdown.includes(example)))
    assert.ok(!exported.markdown.includes('<kbd>'))

    if (process.env.DSH_NOTE_TEST_SCREENSHOTS) {
      await tab.locator('.nl-paper-markdown-preview').screenshot({
        path: join(process.env.DSH_NOTE_TEST_SCREENSHOTS, 'note-interactive-figures.png'),
      })
    }

    const toggle = tab.locator('.nl-paper-markdown-toggle')
    await toggle.click()
    const editor = tab.locator('.nl-paper-markdown-source')
    await editor.fill(markdown.replace('"values":[25,25]', '"values":[25]'))
    await toggle.click()
    assert.equal(await tab.locator('.nl-figure-error').count(), 1)
    assert.match(await tab.locator('code.language-note-figure').textContent(), /"values":\[25\]/)
    assert.equal(await flow.count(), 1)
    const legacy = { type: 'flow', title: 'Legacy route', steps: [
      { label: 'Collect', explanation: 'Gather the records.' },
      { label: 'Check', explanation: 'Compare the records.' },
    ] }
    await toggle.click()
    await editor.fill(['```note-figure', JSON.stringify(legacy), '```'].join('\n'))
    await toggle.click()
    const restored = tab.getByRole('figure', { name: 'Legacy route' })
    assert.equal(await restored.getByRole('img').count(), 2)
    await restored.getByRole('button', { name: 'Check', exact: true }).click()
    assert.equal(await restored.locator('.is-current .nl-flow-visual').getAttribute('aria-label'), 'Collect → Check')
    assert.equal(await restored.locator('.nl-figure-detail').isVisible(), false)
    await restored.locator('summary').click()
    assert.equal(await restored.locator('.nl-figure-detail').innerText(), 'Compare the records.')

    // DSH's KaTeX rules live outside the plugin stylesheet used inside the PNG.
    await tab.addStyleTag({ content: '.katex { font: normal 1.21em/1.2 "Times New Roman", serif }' })
    const widths = await tab.evaluate(async css => {
      const root = document.querySelector('#paper')
      root.style.width = '420px'
      const formula = '$$a+b+c+d+e+f+g+h=42$$'
      window.paper.setPage({ id: 'math-width', blocks: [{ id: 'eq', x: 38, y: 38, width: 744,
        height: 80, placement: 'flow', kind: 'text', markdown: formula, text: formula }] })
      window.paper.setEditing(false)
      const visible = root.querySelector('math > semantics').getBoundingClientRect().width
      const { blob } = await window.paper.reviewPage({ css })
      const bitmap = await createImageBitmap(blob)
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      bitmap.close()
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let left = canvas.width, right = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 200 || data[i] > 110) continue
        const x = (i / 4) % canvas.width
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
      return { visible, image: right - left + 1 }
    }, css)
    assert.ok(widths.visible > 160 && Math.abs(widths.visible - widths.image) < 8, JSON.stringify(widths))
  })
