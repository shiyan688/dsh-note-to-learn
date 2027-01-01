import { t } from './i18n.js'
import { canReflowReading } from './paper-flow.js'
import { isVisible, recordsById } from './note-tree.js'

// DSH 0.4 removed chat.legacy. Only walk the visible suffix of the keyed
// transcript, stopping at the last human message, even if it has no reply.
export function readingChat(view) {
  if (view?.legacy) return view.legacy
  if (!Array.isArray(view?.order) || !view.nodes?.get) return
  let answer, partial, source
  for (let i = view.order.length - 1; i >= 0; --i) {
    const key = view.order[i]
    const node = view.nodes.get(key)
    if (!node?.data || node.visibility === 'hidden') continue
    const data = node.data
    if (node.kind === 'user' || node.kind === 'steering') {
      if (!Number.isFinite(data.seq)) return
      const question = { ...data, kind: node.kind }
      return {
        nodes: answer ? [question, answer] : [question],
        partial: partial?.anchorSeq >= question.seq ? partial : undefined,
        source,
      }
    }
    if (node.kind !== 'assistant-step' || answer || partial) continue
    if (data.status === 'running') {
      source ??= view.nodes.source?.(key)
      partial = { ...data, anchorSeq: node.anchorSeq, blocks: data.blocks ?? [] }
    } else if (data.finalNode?.blocks?.some(block => block.kind === 'text' && block.text.trim())) {
      answer = data.finalNode
    }
  }
}

// The watermark is the last user message already present on entering the
// reader. Loading old messages or opening the reader mid-turn cannot reveal history.
export function latestReadingAnswer(chat, after) {
  const nodes = chat?.nodes ?? []
  const question = nodes.findLast(node => node.kind === 'user' || node.kind === 'steering')
  if (!question || question.seq <= after) return
  const settled = nodes.findLast(node => node.kind === 'assistant' && node.seq > question.seq &&
    node.blocks.some(block => block.kind === 'text' && block.text.trim()))
  const previous = nodes.findLast(node => node.kind === 'assistant' && node.seq < question.seq)
  const stream = chat.partial
  const partial = stream && (!previous || stream.turn > previous.turn) &&
    (!settled || stream.turn > settled.turn || stream.turn === settled.turn && stream.step >= settled.step) &&
    stream.blocks.some(block => block.kind === 'text' && block.text.trim()) ? stream : undefined
  const reply = partial ?? settled
  if (!reply) return
  return {
    question: question.seq,
    text: reply.blocks.filter(block => block.kind === 'text').map(block => block.text).join('\n\n'),
    key: reply.messageId ?? [reply.turn, reply.step].join('/'),
    complete: !partial && !reply.interrupted,
  }
}

// Take the source from the actual submitted text. An excerpt can be added
// before focus mode, survive a restart, or be removed from an unsent draft.
export function readingDestination(surface, question) {
  const submitted = (question?.content ?? []).filter(block => block.type === 'text')
    .map(block => block.text).join('\n')
  const pageId = surface.querySelector('.ntl-paper-root')?.dataset.ntlPage
  if (pageId) {
    const references = submitted.matchAll(/(?:笔记页 ID：|Note page ID:\s*)([\w-]+)(?:\r?\n[>\s]*(?:内容块 ID：|Note block ID:\s*)([\w-]+))?/gu)
    const selected = [...references].findLast(match => match[1] === pageId)
    return { pageId, blockId: selected?.[2] }
  }
  const label = surface.querySelector('[data-textpreview-path]')
  const path = label?.getAttribute('title') || label?.textContent?.trim()
  if (!path) return
  const title = path.split(/[\\/]/).pop()
  const references = submitted.matchAll(/(?:来源：|Source: )([^\r\n]+?)(?:，第 (\d+)(?:–(\d+))? 页|, p\. (\d+)(?:–(\d+))?)/gu)
  const cited = [...references].findLast(match => match[1] === title)
  const top = surface.getBoundingClientRect().top
  const visible = [...surface.querySelectorAll('[data-pdf-page]')].find(item => item.getBoundingClientRect().bottom > top + 48)
  const page = Number(cited?.[2] ?? cited?.[4]) || Number(visible?.dataset.pdfPage) || 1
  const endPage = Number(cited?.[3] ?? cited?.[5])
  return { pdf: { origin: 'pdf', path, title, page, ...(endPage > page ? { endPage } : {}) } }
}

export function storeReadingAnswer(state, target, answer, key) {
  if (!target) throw new Error(t('请先打开要写入的笔记或 PDF。'))
  let { notebooks, sections, pages } = state
  const pageMap = recordsById(pages)
  const sectionMap = recordsById(sections)
  const openBooks = new Set(notebooks.filter(book => !book.deletedAt).map(book => book.id))
  const availableSection = section => isVisible(section, sectionMap, item => openBooks.has(item.notebookId))
  const availablePage = item => isVisible(item, pageMap) && availableSection(sectionMap.get(item.sectionId))
  let page = pages.find(item => availablePage(item) && (target.pageId
    ? item.id === target.pageId : item.readerPdfPath === target.pdf.path))
  if (target.pageId && !page) throw new Error(t('目标笔记已移除。'))
  // Imported PDFs have fixed coordinates. Keep annotations on a linked companion page.
  const parent = page?.background ? page : null
  if (parent) page = pages.find(p => p.parentId === parent.id && p.readerCompanion && availablePage(p))
  if (!page) {
    let section = parent ? sectionMap.get(parent.sectionId) : sections.find(s => s.kind !== 'group' && availableSection(s))
    if (!section) {
      let book = notebooks.find(n => !n.deletedAt)
      if (!book) {
        book = { id: crypto.randomUUID(), title: t('学习笔记') }
        notebooks = [...notebooks, book]
      }
      section = { id: crypto.randomUUID(), notebookId: book.id, kind: 'section', title: t('阅读笔记') }
      sections = [...sections, section]
    }
    page = {
      id: crypto.randomUUID(), sectionId: section.id, title: t('{0} · 阅读笔记', parent?.title ?? target.pdf.title),
      ...(parent ? { parentId: parent.id, readerCompanion: true } : { readerPdfPath: target.pdf.path }),
      width: 820, height: 1120, tags: [], strokes: [], blocks: [],
    }
    pages = [...pages, page]
  }
  if (page.blocks.some(b => b.readerAnswerKey === key)) return state
  const blocks = [...page.blocks]
  const width = Math.max(200, (page.width || 820) - 76)
  const charsPerLine = Math.max(15, Math.floor(width / 13))
  const lines = answer.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / charsPerLine)), 0)
  const height = Math.max(48, lines * 24 + 26)
  const anchor = target.blockId && canReflowReading(page) ? blocks.find(b => b.id === target.blockId) : null
  let y = 38
  if (anchor) {
    y = anchor.y + anchor.height + 24
    for (const [index, block] of blocks.entries()) {
      if (block.y > anchor.y) blocks[index] = { ...block, y: block.y + height + 24 }
    }
  } else {
    for (const block of blocks) y = Math.max(y, block.y + block.height + 24)
    for (const stroke of page.strokes ?? []) {
      for (const point of stroke.points ?? []) y = Math.max(y, point.y + (stroke.size || 0) + 24)
    }
  }
  const source = target.pdf ?? (parent && { pageId: parent.id, title: parent.title })
  const block = {
    id: crypto.randomUUID(), kind: 'text', placement: 'flow', x: 38, y, width, height,
    markdown: answer, text: answer, readerAnswerKey: key, ...(source ? { source } : {}),
  }
  blocks.splice(anchor ? blocks.indexOf(anchor) + 1 : blocks.length, 0, block)
  const nextHeight = Math.max(page.height || 1120, ...blocks.map(b => b.y + b.height + 36))
  if (nextHeight > 8192) throw new Error(t('此页空间不足，请选择其他笔记页。'))
  return { ...state, notebooks, sections, pages: pages.map(p => p.id === page.id ? { ...p, height: nextHeight, blocks } : p) }
}
