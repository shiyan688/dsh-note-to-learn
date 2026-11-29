import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { build } from 'esbuild'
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
      stdin: { contents: 'export { mountPaper } from "./lib/paper.js"; export { connectNotePreviews } from "./lib/note-preview-client.js";',
        resolveDir: root },
      bundle: true, format: 'iife', globalName: 'TestNotes', platform: 'browser', write: false,
    })
    await tab.goto(`http://127.0.0.1:${server.address().port}/`)
    const css = await readFile(join(root, 'lib', 'paper.css'), 'utf8')
    await tab.addStyleTag({ content: css })
    await tab.addScriptTag({ content: bundle.outputFiles[0].text })
    await tab.evaluate(({ original, sessionId, css }) => {
      TestNotes.mountPaper(document.querySelector('#paper'), { page: original })
      TestNotes.connectNotePreviews(document, { getSnapshot: () => sessionId, subscribe: () => () => {} }, css)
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
    const read = tools.get('note_read')
    const first = await read.execute(review, exec)
    assert.equal(first.preview.revision, revision)
    assert.equal(first.preview.status, 'ready', first.preview.message)
    assert.equal(first.preview.part, 1)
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
    await tab.exposeFunction('noteRequest', (workspace, route, { query, json } = {}) => {
      assert.equal(workspace, cwd)
      if (route === 'state') return notes.read(cwd, query)
      assert.equal(route, 'write')
      return notes.write(cwd, json)
    })
    await tab.goto(origin)
    for (const css of ['client.css', 'paper.css']) {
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
      const library = TestNotes.createLibrary(cwd, window.noteRequest)
      const subscribers = new Set()
      let pending = []
      window.modeTest = { library, clips: [], queue(text) {
        pending = [{ kind: 'text', text }]
        subscribers.forEach(listener => listener())
      } }
      TestNotes.mountNotebook(document.querySelector('main'), {
        library, startupPageId: pageId, getPending: () => pending,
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
    assert.equal(examples.length, 4)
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
    const diagram = tab.getByRole('region', { name: 'Review a result', exact: true })
    assert.equal(await diagram.locator('.nl-diagram-level').count(), 3)
    const check = diagram.getByRole('button', { name: 'Check the evidence' })
    await check.click()
    assert.match(await diagram.locator('.nl-diagram-connections').textContent(), /Pass → Save the result.*Revise → Revise the draft/)
    assert.equal(await check.getAttribute('aria-pressed'), 'true')
    const plot = tab.getByRole('region', { name: 'Response over time' })
    await plot.getByRole('slider').fill('1')
    assert.match(await plot.locator('output').textContent(), /Time 1 s.*Response 38%.*31%–45%/)
    await plot.getByRole('button', { name: 'Condition B' }).press('Space')
    assert.match(await plot.locator('output').textContent(), /Condition B.*Response 22%/)
    await plot.getByRole('button', { name: 'Condition A' }).press('Space')
    const painted = await tab.locator('canvas.nl-figure-canvas').evaluateAll(drawings => drawings.map(canvas => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      return pixels.some((channel, index) => index % 4 === 3 && channel > 0)
    }))
    assert.deepEqual(painted, [true, true])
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
        offset % 4 === 0 && color === 37 && data[offset + 1] === 116 && data[offset + 2] === 120)
      return { ...review, plotted }
    }, css)
    assert.equal(review.figures, 4)
    assert.equal(review.issueCount, 0)
    assert.equal(review.plotted, true)
    assert.equal(review.figureSuggestions[0].heading, 'Training trajectory')
    assert.equal(review.figureSuggestions[0].type, 'plot')
    const flow = tab.getByRole('region', { name: 'Two draws', exact: true })
    const second = flow.getByRole('button', { name: 'Second draw' })
    await second.click()
    assert.equal(await second.getAttribute('aria-pressed'), 'true')
    assert.match(await flow.locator('.nl-figure-detail').textContent(), /does not change these probabilities/)

    const chart = tab.getByRole('region', { name: 'Probability of AA and AB' })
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
      let paintedBar = false, paintedPlot = false
      for (let offset = 0; offset < data.length; offset += 4) {
        if (data[offset] === red && data[offset + 1] === green && data[offset + 2] === blue) {
          paintedBar = true
        }
        if (data[offset] === 37 && data[offset + 1] === 116 && data[offset + 2] === 120) {
          paintedPlot = true
        }
      }
      return { markdown: imported.blocks[0].markdown, paintedBar, paintedPlot }
    }, page)
    assert.ok(exported.paintedBar, 'The preview includes the bar, not just its text label.')
    assert.ok(exported.paintedPlot, 'The export includes the plotted data.')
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
  })
