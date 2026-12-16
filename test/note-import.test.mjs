import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeNoteText, prepareImport } from '../lib/note-import.js'

test('local text import supports Windows BOMs, UTF-8 and legacy Chinese, and rejects binary text', () => {
  const source = '汉字 # 《研究》'
  assert.equal(decodeNoteText(Buffer.from(source)), source)
  const utf16 = Buffer.from('\ufeff' + source, 'utf16le')
  assert.equal(decodeNoteText(utf16), source)
  assert.equal(decodeNoteText(utf16.swap16()), source)
  assert.equal(decodeNoteText(Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4)), '中文')
  assert.throws(() => decodeNoteText(Uint8Array.of(1, 0, 4, 0)), /UTF-8/)
})

test('multi-file import preserves order, headings, plain text and distinct PDF identities', async () => {
  const pdf = new File(['fixture'], 'notes.PDF')
  const pages = await prepareImport([
    new File(['# Model\r\n\r\n$z$'], 'intro.Markdown', { type: 'text/plain' }),
    pdf, pdf,
    new File(['  # Literal\r\n**bold**\r\n'], 'sample.a.TXT'),
  ], { readPdf: async () => [{ pageNumber: 1 }, { pageNumber: 2 }] })
  assert.deepEqual(pages.map(p => p.title), ['Model', 'notes · 1', 'notes · 2', 'notes · 1', 'notes · 2', 'sample.a'])
  assert.equal(new Set(pages.map(p => p.id)).size, 6)
  assert.equal(pages[0].blocks[0].markdown, '$z$')
  assert.equal(pages[1].background.collectionId, pages[2].background.collectionId)
  assert.notEqual(pages[1].background.collectionId, pages[3].background.collectionId)
  assert.equal(pages[5].blocks[0].text, '  # Literal\n**bold**\n')
  assert.equal(pages[5].blocks[0].markdown, undefined)
})

test('file types and limits are checked before opening any PDF in the batch', async () => {
  let opened = 0
  const check = bad => prepareImport([new File([], 'scan.pdf'), bad], { readPdf: () => { opened++; return [] } })
  await assert.rejects(check(new File([], 'file.exe', { type: 'text/plain' })), /TXT/)
  await assert.rejects(check({ name: 'a.txt', size: 2 * 1024 * 1024 + 1 }), /2 MiB/)
  await assert.rejects(check({ name: 'b.pdf', size: 36 * 1024 * 1024 + 1 }), /36 MiB/)
  assert.equal(opened, 0)
})

test('cancellation during a PDF discards the batch and skips the next file', async () => {
  const controller = new AbortController()
  let opened = 0
  const files = ['one.pdf', 'two.pdf'].map(name => new File([], name))
  await assert.rejects(prepareImport(files, {
    signal: controller.signal,
    readPdf: async () => { opened++; controller.abort(); return [{ pageNumber: 1 }] },
  }), { name: 'AbortError' })
  assert.equal(opened, 1)
})
