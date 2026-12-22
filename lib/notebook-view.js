import { getLanguage, setLanguage, t } from './i18n.js'
import { twoCard } from './note-components.js'
import { zipSync, strToU8 } from 'fflate'
import { dataUrl, download, makePdf, readPdf } from './documents.js'
import { noteFileTypes, prepareImport } from './note-import.js'
import { isVisible, recordsById } from './note-tree.js'
import { button, chooseDialog, confirmDialog, element as el, inputDialog, openDialog, pickFile, toast } from './note-ui.js'
import { copyPage, exportPageMarkdown, movePage, searchPages } from './notebooks.js'
import { exportPaperPage, mountPaper } from './paper.js'
import { sampleFigureMarkdown } from './paper-figure.js'

const id = () => crypto.randomUUID()
const active = entries => entries.filter(entry => !entry.deletedAt)
const notebookRoot = (title, notebookId = id()) => ({ id: notebookId, title })
const sectionRoot = (title, notebookId, kind = 'section', parentId = null) => ({ id: id(), notebookId, title, parentId, kind })
const blank = (sectionId, title, parentId = null) => ({ id: id(), sectionId, title, parentId, tags: [], blocks: [], strokes: [] })

function* treeRows(entries, maxDepth) {
  const children = Map.groupBy(entries, item => item.parentId ?? null)
  function* visit(parentId, depth) {
    if (depth > maxDepth) return
    for (const item of children.get(parentId) ?? []) {
      yield { item, depth }
      yield* visit(item.id, depth + 1)
    }
  }
  yield* visit(null, 0)
}

export function mountNotebook(root, { library, preview, getPending, setPending, openSource, openWeb, subscribePending, startupPageId, onPageChange, focusControl, openPadNote, updatePlugin }) {
  root.classList.add('ntl-notebook')
  const view = root.ownerDocument.defaultView
  const lifetime = new view.AbortController()
  const toolbar = el('div', { className: 'ntl-workspace-bar' })
  const grid = el('div', { className: 'ntl-workspace-grid' })
  const navigation = el('nav', { id: `ntl-library-${id()}`, className: 'ntl-library', 'aria-label': t('笔记目录') })
  const body = el('section', { className: 'ntl-document' })
  const titlebar = el('div', { className: 'ntl-pagebar' })
  const readingTools = el('div', { className: 'ntl-reading-tools' })
  const paperRoot = el('div', { className: 'ntl-paper-root' })
  const pageTurns = el('nav', { className: 'ntl-page-turns', 'aria-label': t('阅读翻页'), hidden: '' })
  const placement = el('div', { className: 'ntl-placement', hidden: '' })
  const status = el('div', { className: 'ntl-status', role: 'status', 'aria-atomic': 'true' })
  const paperControls = el('div', { className: 'ntl-paper-controls' })
  const footerControls = el('div', { className: 'ntl-footer-controls' }, pageTurns, paperControls)
  const footer = el('footer', { className: 'ntl-workspace-footer' }, status, footerControls)
  const navigationToggle = button(el('span', { 'aria-hidden': 'true', className: 'ntl-icon-library' }), () => {
    setLibraryVisible(navigation.hidden)
    if (!compact && !inFocusMode) wideLibraryVisible = !navigation.hidden
    if (compact && !navigation.hidden) {
      const search = navigation.querySelector('input')
      if (search) search.focus({ preventScroll: true })
    }
  }, { className: 'ntl-icon-button', 'aria-label': t('切换笔记目录'), 'aria-controls': navigation.id, title: t('切换笔记目录') })
  const languagePicker = el('select', { className: 'ntl-language', 'aria-label': '语言 / Language' },
    el('option', { value: 'zh-CN', lang: 'zh-CN' }, '简体中文'),
    el('option', { value: 'en', lang: 'en' }, 'English'))
  languagePicker.value = getLanguage()
  languagePicker.addEventListener('change', () => setLanguage(languagePicker.value))
  grid.append(navigation, body)
  body.append(placement, paperRoot)
  root.replaceChildren(toolbar, grid, footer)
  let notebookId, sectionId, pageId, paper, mountedPage
  let editing = false
  let compact
  let wideLibraryVisible = true
  let inFocusMode = false
  let previousDirectory
  let query = ''
  let dragId
  let alive = true
  let importing = false
  let currentImport = null
  let pickingFile = false
  let libraryLocked = false
  let applying = false
  let busy = ''

  function setLibraryVisible(visible) {
    const focused = document.activeElement
    const hidesFocus = (!visible && navigation.contains(focused)) ||
      (compact && visible && (body.contains(focused) || footerControls.contains(focused)))
    navigation.hidden = !visible
    body.hidden = Boolean(compact && visible)
    footerControls.hidden = body.hidden
    root.dataset.library = visible ? 'open' : 'closed'
    navigationToggle.setAttribute('aria-expanded', String(visible))
    if (hidesFocus) navigationToggle.focus({ preventScroll: true })
  }

  function layout() {
    const width = root.clientWidth
    if (!width) return
    const narrow = width < 590
    const focused = root.hasAttribute('data-ntl-reading-surface')
    if (compact === narrow && focused === inFocusMode) return
    const entering = focused && !inFocusMode
    const leaving = !focused && inFocusMode
    if (entering) previousDirectory = { compact, open: !navigation.hidden }
    compact = narrow
    inFocusMode = focused
    root.dataset.layout = compact ? 'compact' : 'wide'
    if (entering) setLibraryVisible(false)
    else if (leaving && previousDirectory?.compact === compact) setLibraryVisible(previousDirectory.open)
    else setLibraryVisible(!compact && (focused ? !navigation.hidden : wideLibraryVisible))
  }
  const layoutObserver = new view.ResizeObserver(layout)
  layoutObserver.observe(root)
  const modeObserver = new view.MutationObserver(layout)
  modeObserver.observe(root, { attributes: true, attributeFilter: ['data-ntl-reading-surface'] })
  layout()

  document.addEventListener('pointerdown', event => {
    for (const open of root.querySelectorAll('details[data-ntl-menu][open]')) {
      if (!open.contains(event.target)) open.open = false
    }
  }, { capture: true, signal: lifetime.signal })
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    const open = root.querySelector('details[data-ntl-menu][open]')
    if (open) {
      open.open = false
      open.querySelector('summary').focus({ preventScroll: true })
    } else if (compact && !navigation.hidden) {
      setLibraryVisible(false)
      navigationToggle.focus({ preventScroll: true })
    } else return
    event.preventDefault()
    event.stopPropagation()
  }, { capture: true, signal: lifetime.signal })

  const showError = cause => toast(cause?.message ?? String(cause), true)
  const run = action => async event => {
    try { await action(event) } catch (cause) { if (alive) showError(cause) }
  }
  const importLabel = t('导入 PDF、Markdown 或 TXT')
  const toolbarImport = button(t('导入'), run(chooseImport), {
    className: 'ntl-import', 'aria-label': t('导入文件'), title: importLabel, disabled: true,
  })
  const emptyImport = button(t('导入文件'), run(chooseImport), { className: 'ntl-mode-toggle', title: importLabel })
  const savePage = (next, structure = false) => library.edit(state => ({
    ...state,
    pages: state.pages.map(page => {
      if (page.id !== next.id || page.deletedAt) return page
      if (structure) return next
      const { blocks, strokes, width, height } = next
      return { ...page, blocks, strokes, width, height }
    }),
  }), root, structure)
  const selected = () => library.data?.pages.find(page => page.id === pageId && !page.deletedAt)

  function select(page) {
    if (!page) return
    const section = library.data?.sections.find(item => item.id === page.sectionId)
    if (section) notebookId = section.notebookId
    sectionId = page.sectionId
    pageId = page.id
    query = ''
    const fromCompactLibrary = compact && !navigation.hidden
    if (fromCompactLibrary) setLibraryVisible(false)
    renderNavigation()
    renderPage(true)
    if (fromCompactLibrary) titlebar.querySelector('h2')?.focus({ preventScroll: true })
  }

  const addNotebook = async () => {
    const title = await inputDialog(t('新建笔记本'), t('笔记本名称'))
    if (!title || !alive) return
    const notebook = notebookRoot(title)
    const section = sectionRoot(t('常规'), notebook.id)
    const page = blank(section.id, t('无标题笔记'))
    library.edit(state => ({ ...state, notebooks: [...state.notebooks, notebook], sections: [...state.sections, section], pages: [...state.pages, page] }), root)
    select(page)
  }

  function ensureSection(state, newSections, newNotebooks, preferredSection = sectionId, preferredBook = notebookId) {
    const sectionsById = recordsById(state.sections)
    const current = sectionsById.get(preferredSection)
    if (preferredSection && !isVisible(current, sectionsById, s => s.notebookId === preferredBook)) {
      throw new Error(t('原分区已变更，请重新选择导入位置。'))
    }
    if (current && current.kind !== 'group') return current.id
    const notebook = active(state.notebooks).find(entry => entry.id === preferredBook) ?? active(state.notebooks)[0] ?? notebookRoot(t('学习笔记'))
    if (!state.notebooks.includes(notebook)) newNotebooks.push(notebook)
    const section = sectionRoot(t('常规'), notebook.id, 'section', current?.id)
    newSections.push(section)
    return section.id
  }

  const addSection = async (kind, parentId = null) => {
    if (!notebookId) return addNotebook()
    const title = await inputDialog(kind === 'group' ? t('新建分区组') : t('新建分区'), t('名称'))
    if (!title || !alive) return
    const section = sectionRoot(title, notebookId, kind, parentId)
    library.edit(state => ({ ...state, sections: [...state.sections, section] }), root)
    sectionId = section.id
    pageId = undefined
    renderNavigation()
    renderPage(true)
  }

  const addPage = async (parentId = null) => {
    const title = await inputDialog(parentId ? t('新建子页') : t('新建页面'), t('页面标题'), t('无标题笔记'))
    if (!title || !alive) return
    let page
    library.edit(state => {
      const sections = [...state.sections], notebooks = [...state.notebooks]
      page = blank(ensureSection(state, sections, notebooks), title, parentId)
      return { ...state, sections, notebooks, pages: [...state.pages, page] }
    }, root)
    select(page)
  }

  const rename = async (kind, entry) => {
    const title = await inputDialog(t('重命名'), t('名称'), entry.title)
    if (title && alive) library.edit(state => ({ ...state, [kind]: state[kind].map(item => item.id === entry.id ? { ...item, title } : item) }), root)
  }

  const trash = async (kind, entry) => {
    if (!await confirmDialog(t('移到回收站'), t('将「{0}」移到回收站？', entry.title), t('移到回收站')) || !alive) return
    library.edit(state => ({ ...state, [kind]: state[kind].map(item => item.id === entry.id ? { ...item, deletedAt: new Date().toISOString() } : item) }), root)
  }

  const recycleBin = () => openDialog(t('回收站'), ({ body: content, actions, leave }) => {
    const removed = ['notebooks', 'sections', 'pages'].flatMap(kind => library.data[kind].filter(entry => entry.deletedAt).map(entry => [kind, entry]))
    if (!removed.length) content.append(el('p', {}, t('回收站为空。')))
    for (const [kind, entry] of removed) content.append(el('div', { className: 'ntl-dialog-row' }, entry.title, button(t('恢复'), () => {
      library.edit(state => ({ ...state, [kind]: state[kind].map(item => item.id === entry.id ? { ...item, deletedAt: null } : item) }), root)
      leave()
    })))
    actions.append(button(t('关闭'), () => leave()))
  })

  const history = async page => {
    await library.save()
    const versions = await library.send('history', { query: { page: page.id } })
    if (!versions.length) { toast(t('此页暂无历史版本。')); return }
    const versionId = await chooseDialog(t('页面历史'), t('恢复到版本'), versions.map(item => [item.id, new Date(item.savedAt).toLocaleString(getLanguage())]))
    if (versionId && alive && await confirmDialog(t('恢复页面'), t('将「{0}」恢复到所选版本？当前版本仍在历史里。', page.title), t('恢复'))) {
      await library.restore('restore', { pageId: page.id, versionId })
    }
  }

  const changePageLocation = async (page, copy) => {
    const sections = active(library.data.sections).filter(section => section.kind !== 'group' && active(library.data.notebooks).some(n => n.id === section.notebookId))
    const target = await chooseDialog(copy ? t('复制页面') : t('移动页面'), t('选择分区'), sections.map(section => [section.id, `${library.data.notebooks.find(n => n.id === section.notebookId)?.title} / ${section.title}`]))
    if (!target || !alive) return
    const result = copy ? copyPage(library.data, page.id, { sectionId: target }) : { state: movePage(library.data, page.id, { sectionId: target }), pageId: page.id }
    library.edit(() => result.state, root)
    select(library.data.pages.find(item => item.id === result.pageId))
  }

  function reconcileSelection() {
    const data = library.data
    if (!data) return
    const notebooks = active(data.notebooks)
    if (!notebooks.some(item => item.id === notebookId)) notebookId = notebooks[0]?.id
    const sections = active(data.sections).filter(item => item.notebookId === notebookId)
    if (!sections.some(item => item.id === sectionId)) sectionId = sections.find(item => item.kind !== 'group')?.id
    const pages = searchPages(data, '', { notebookId, sectionId }).map(entry => entry.page)
    if (!pages.some(item => item.id === pageId)) pageId = pages[0]?.id
    if (!startupPageId) return
    const requested = searchPages(data, '').find(entry => entry.page.id === startupPageId)?.page
    startupPageId = undefined
    if (requested) select(requested)
  }

  function menu(name, entries, variant = '') {
    const label = el('span', { className: 'ntl-menu-label' }, name)
    const summary = el('summary', { title: name, 'aria-label': name }, label)
    const details = el('details', { className: `ntl-menu ${variant}`, 'data-ntl-menu': '' }, summary)
    details.append(el('div', { className: 'ntl-menu-items' }, ...entries.map(([text, action]) => button(text, run(() => {
      details.open = false
      summary.focus({ preventScroll: true })
      return action()
    })))))
    return details
  }

  function renderPageList(container) {
    if (!library.data) return
    if (query) {
      const matching = searchPages(library.data, query)
      container.append(...matching.map(({ page, section, notebook }) => button(
        el('span', { className: 'ntl-result' },
          el('span', { className: 'ntl-row-title', dir: 'auto' }, page.title),
          el('span', { className: 'ntl-result-path', dir: 'auto' }, `${notebook.title} / ${section.title}`)),
        () => select(page), { title: page.title, className: 'ntl-tree', 'data-ntl-nav-key': `page:${page.id}`, 'aria-current': page.id === pageId ? 'page' : null })))
      if (!matching.length) container.append(el('p', { className: 'ntl-muted' }, t('没有匹配页面。')))
      return
    }
    const pages = active(library.data.pages).filter(page => page.sectionId === sectionId)
    for (const { item: page, depth } of treeRows(pages, 10)) {
      const title = el('span', { className: 'ntl-row-title', dir: 'auto' }, page.title)
      const row = button(title, () => select(page), { className: 'ntl-tree ntl-page-row', 'data-ntl-nav-key': `page:${page.id}`, 'aria-current': page.id === pageId ? 'page' : null, draggable: 'true', title: page.title })
      row.style.setProperty('--ntl-indent', `${Math.min(depth, 5) * 12}px`)
      row.addEventListener('dragstart', event => { dragId = page.id; event.dataTransfer.setData('text/plain', page.id); event.dataTransfer.effectAllowed = 'move' })
      row.addEventListener('dragend', () => { dragId = undefined })
      row.addEventListener('dragover', event => { if (dragId && dragId !== page.id) event.preventDefault() })
      row.addEventListener('drop', run(event => {
        if (!dragId || dragId === page.id) return
        event.preventDefault()
        library.edit(state => movePage(state, dragId, { sectionId, parentId: page.parentId, beforeId: page.id }), root)
        dragId = undefined
      }))
      container.append(row)
    }
  }

  function renderNavigation() {
    const data = library.data
    if (!data) { navigation.replaceChildren(); return }
    const scrollTop = navigation.querySelector('.ntl-nav-scroll')?.scrollTop ?? 0
    const focused = document.activeElement
    const focusKey = navigation.contains(focused) ? focused.dataset.ntlNavKey : null
    const books = active(data.notebooks)
    const book = books.find(entry => entry.id === notebookId)
    const search = el('input', { type: 'search', value: query, placeholder: t('搜索所有笔记'), 'aria-label': t('搜索所有笔记'), 'data-ntl-nav-key': 'search' })
    const pages = el('div', { className: 'ntl-pages' })
    const pagesLabel = el('div', { className: 'ntl-nav-label' })
    const bookPicker = el('select', { 'aria-label': t('笔记本'), 'data-ntl-nav-key': 'books' }, ...books.map(item => el('option', { value: item.id }, item.title)))
    bookPicker.value = book?.id ?? ''
    bookPicker.addEventListener('change', () => { notebookId = bookPicker.value; sectionId = pageId = undefined; reconcileSelection(); renderNavigation(); renderPage(true) })
    const sectionControls = []
    const sections = active(data.sections).filter(entry => entry.notebookId === notebookId)
    for (const { item: section, depth } of treeRows(sections, 8)) {
      const title = el('span', { className: 'ntl-row-title', dir: 'auto' }, section.title)
      const row = button(title, () => {
        sectionId = section.id; pageId = undefined; reconcileSelection(); renderNavigation(); renderPage(true)
      }, { className: 'ntl-tree ntl-section-row', 'data-ntl-nav-key': `section:${section.id}`, 'data-kind': section.kind, 'aria-current': section.id === sectionId ? 'true' : null, title: section.title })
      row.style.setProperty('--ntl-indent', `${Math.min(depth, 5) * 10}px`)
      sectionControls.push(row)
    }
    const currentSection = sections.find(item => item.id === sectionId)
    const bookMenu = [[t('新建笔记本'), addNotebook], [t('新建分区'), () => addSection('section', currentSection?.kind === 'group' ? currentSection.id : null)], [t('新建分区组'), () => addSection('group', currentSection?.kind === 'group' ? currentSection.id : null)]]
    if (book) bookMenu.push([t('重命名笔记本'), () => rename('notebooks', book)], [t('回收笔记本'), () => trash('notebooks', book)])
    if (currentSection) bookMenu.push([t('重命名分区'), () => rename('sections', currentSection)], [t('回收分区'), () => trash('sections', currentSection)])
    const sectionList = el('div', { className: 'ntl-sections-wrap' },
      el('div', { className: 'ntl-nav-label' }, t('分区')),
      el('div', { className: 'ntl-sections' }, ...sectionControls))
    const navScroll = el('div', { className: 'ntl-nav-scroll' }, sectionList, pagesLabel, pages)
    const updateResults = () => {
      sectionList.hidden = Boolean(query) || !sections.length
      pagesLabel.textContent = query ? t('搜索结果') : t('页面')
      pages.replaceChildren()
      renderPageList(pages)
    }
    search.addEventListener('input', () => {
      query = search.value.trim()
      navScroll.scrollTop = 0
      updateResults()
    })
    navigation.replaceChildren(el('div', { className: 'ntl-nav-head' },
      el('div', { className: 'ntl-bookpick' }, bookPicker, menu(t('管理'), bookMenu, 'ntl-menu-icon')),
      el('div', { className: 'ntl-search' }, search)), navScroll)
    updateResults()
    navScroll.scrollTop = scrollTop
    if (focusKey) navigation.querySelector(`[data-ntl-nav-key="${view.CSS.escape(focusKey)}"]`)?.focus({ preventScroll: true })
  }

  async function requestPlacement() {
    const list = getPending()
    if (!list.length) return
    placement.hidden = false
    const hint = editing ? t('点击纸面放置 {0} 项', list.length) : t('点「编辑」后可放置 {0} 项摘录。', list.length)
    placement.replaceChildren(el('span', { className: 'ntl-placement-hint' }, hint), ...(editing
      ? [button(t('追加到页面'), run(() => dropMaterials()), { className: 'ntl-primary' })]
      : []), button(t('取消'), () => setPending([])))
  }

  async function dropMaterials(point) {
    const materials = getPending()
    if (!editing || !materials.length || !paper || applying) return
    applying = true
    const destination = paper
    try {
      const placed = await destination.insert(materials, point)
      if (placed.length) setPending(getPending().filter(item => !materials.includes(item)))
    } finally { applying = false }
  }

  const onPlace = run(event => {
    if (!editing || !getPending().length || !paper?.matchesPaper(event.target)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    return dropMaterials(paper.pointFromEvent(event))
  })
  paperRoot.addEventListener('click', onPlace, true)

  function canImport() {
    return alive && !importing && !applying && !libraryLocked && Boolean(library.data)
  }

  async function chooseImport() {
    if (pickingFile || !canImport()) return
    pickingFile = true
    try {
      const files = await pickFile(noteFileTypes, true)
      if (files.length) await importContent(files)
    } finally { pickingFile = false }
  }

  async function importContent(files, url) {
    if (!canImport()) return
    const targetSection = sectionId ?? null, targetBook = notebookId ?? null, previousPage = pageId
    const controller = new AbortController()
    const { signal } = controller
    importing = true
    currentImport = controller
    busy = t('正在导入…')
    renderStatus()
    try {
      if (url) files = [await downloadPdf(url, signal)]
      const pages = await prepareImport(files, {
        readPdf, signal, fromUrl: url?.href,
        progress(index, count, page, total) {
          const batch = count > 1 ? t('正在导入 {0}/{1}', index, count) : ''
          const detail = total ? t('PDF 第 {0}/{1} 页', page, total) : ''
          busy = [batch, detail].filter(Boolean).join(' · ') || t('正在导入…')
          renderStatus()
        },
      })
      if (!alive || signal.aborted || !pages.length) return
      currentImport = null
      busy = t('正在保存…')
      renderStatus()
      const followImport = previousPage === pageId && targetSection === (sectionId ?? null) && targetBook === (notebookId ?? null)
      let first
      library.edit(state => {
        const sections = [...state.sections], notebooks = [...state.notebooks]
        const destination = ensureSection(state, sections, notebooks, targetSection, targetBook)
        if (targetBook && !state.notebooks.some(book => book.id === targetBook && !book.deletedAt)) {
          throw new Error(t('原分区已变更，请重新选择导入位置。'))
        }
        const added = pages.map(page => ({ ...page, sectionId: destination }))
        first = added[0]
        const next = { ...state, sections, notebooks, pages: [...state.pages, ...added] }
        // A write sends the entire library. Reject oversize imports before they
        // can block the user's existing edits from being saved.
        if (new Blob([JSON.stringify({ state: next, expectedRevision: Number.MAX_SAFE_INTEGER })]).size > 128 * 1024 * 1024)
          throw new Error(t('导入后笔记库将超过 128 MiB，请先精简笔记库。'))
        return next
      }, root)
      if (followImport) select(first)
      await library.save()
      if (alive && (files.length > 1 || !followImport)) toast(t('已导入 {0} 个文件，共 {1} 页。', files.length, pages.length))
    } catch (error) {
      if (!signal.aborted) throw error
    } finally {
      currentImport = null
      importing = false
      busy = ''
      if (alive) renderStatus()
    }
  }

  function handleFileDrag(event) {
    if (editing || !event.dataTransfer?.types.includes('Files')) return
    event.preventDefault()
    event.stopPropagation()
    if (event.type === 'drop') {
      delete root.dataset.fileDrop
      const files = Array.from(event.dataTransfer.files)
      if (files.length) return importContent(files)
    } else {
      event.dataTransfer.dropEffect = canImport() ? 'copy' : 'none'
      if (canImport()) root.dataset.fileDrop = t('松开以导入当前分区')
    }
  }
  const captureFiles = { signal: lifetime.signal, capture: true }
  root.addEventListener('dragover', handleFileDrag, captureFiles)
  root.addEventListener('drop', run(handleFileDrag), captureFiles)
  root.addEventListener('dragleave', event => {
    if (!root.contains(event.relatedTarget)) delete root.dataset.fileDrop
  }, captureFiles)

  const importUrl = async () => {
    if (!canImport()) return
    const text = await inputDialog(t('打开在线 PDF'), t('HTTPS 链接'))
    if (!text) return
    const url = new URL(text)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error(t('请输入可公开读取的 HTTPS PDF 链接。'))
    await importContent([], url)
  }

  async function downloadPdf(url, signal) {
    let response
    try { response = await fetch(url, { credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) }) }
    catch { throw new Error(t('站点未允许直接读取，或连接超时。可先在浏览器下载，再从本地导入。')) }
    if (!response.ok || !response.body) throw new Error(t('在线 PDF 下载失败。'))
    const reader = response.body.getReader()
    const chunks = []
    let size = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 36 * 1024 * 1024) throw new Error(t('请导入 36 MiB 以内的 PDF。'))
        chunks.push(value)
      }
    } finally { await reader.cancel().catch(() => {}) }
    let file = url.pathname.split('/').at(-1) || t('在线资料.pdf')
    try { file = decodeURIComponent(file) } catch { /* Keep malformed escapes verbatim. */ }
    return new File(chunks, /\.pdf$/i.test(file) ? file : file + '.pdf', { type: 'application/pdf' })
  }

  const exportBackup = async () => {
    const data = library.data
    if (!data) return
    let backup
    if (library.error?.status === 409) backup = { format: 'dsh-note-to-learn-backup', version: 1, exportedAt: new Date().toISOString(), state: data }
    else { await library.save(); backup = await library.send('backup') }
    download(new Blob([JSON.stringify(backup)], { type: 'application/json' }), 'dsh-note-to-learn-backup.json')
  }

  const restoreBackup = async () => {
    const [file] = await pickFile('.json,application/json')
    if (!file || !alive || !await confirmDialog(t('恢复备份'), t('此操作会用备份替换当前工作区的笔记内容。'), t('恢复备份'))) return
    if (file.size > 128 * 1024 * 1024) throw new Error(t('备份文件超出 128 MiB。'))
    await library.restore('backup-restore', { backup: JSON.parse(await file.text()) })
  }

  const exportMarkdown = async page => {
    const pageImage = page.strokes?.length ? await dataUrl(await exportPaperPage(document, page)) : undefined
    const { markdown, attachments } = exportPageMarkdown(page, { pageImage })
    if (!attachments.length) { download(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }), `${page.title}.md`); return }
    const content = { [t('笔记.md')]: strToU8(markdown) }
    for (const attachment of attachments) content[attachment.path] = new Uint8Array(await (await fetch(attachment.dataUrl)).arrayBuffer())
    download(new Blob([zipSync(content)], { type: 'application/zip' }), `${page.title}.zip`)
  }

  const exportPdf = async (pages, title) => {
    if (!pages.length) throw new Error(t('此分区没有可导出的页面。'))
    const pdf = await makePdf(pages, page => exportPaperPage(document, page))
    download(pdf, `${title}.pdf`)
  }

  const ocr = async page => {
    const lang = await chooseDialog(t('识别图像文字'), t('语言'), [['chi_sim', t('简体中文')], ['eng', t('英语')]])
    if (!lang || !alive || !paper) return
    const block = paper.getSelectionBlock()
    const clips = await paper.captureSelection().catch(() => [])
    const clip = clips.find(item => item.kind === 'image')
    const image = clip?.blob ?? (clip?.dataUrl ? await (await fetch(clip.dataUrl)).blob() : await paper.exportPage())
    busy = t('正在识别…'); renderStatus()
    try {
      const { text } = await library.send('ocr', { query: { lang }, blob: image })
      if (!text) { toast(t('未识别到文字。')); return }
      const current = library.data.pages.find(item => item.id === page.id && !item.deletedAt)
      if (current) savePage(block?.kind === 'image'
        ? { ...current, blocks: current.blocks.map(item => item.id === block.id ? { ...item, ocrText: text } : item) }
        : { ...current, ocrText: text }, true)
      await openDialog(t('识别结果'), ({ body: content, actions, leave }) => {
        const editable = el('textarea', { rows: 9, value: text, 'aria-label': t('识别出的文字') })
        content.append(editable)
        actions.append(button(t('关闭'), () => leave()), button(t('放到纸面'), () => {
          if (paper && pageId === page.id) { setPending([{ kind: 'text', text: editable.value, name: t('识别结果') }]); leave() }
        }, { className: 'ntl-primary' }))
      })
    } finally { busy = ''; renderStatus() }
  }

  async function toggleEditing() {
    if (!paper || !selected()) return
    editing = !editing
    paper.setEditing(editing)
    renderPageBar(selected())
    renderPageTurns(selected())
    updatePlacement()
    titlebar.querySelector('.ntl-mode-toggle').focus({ preventScroll: true })
    if (!editing) await library.save()
  }

  function renderPageTurns(page) {
    pageTurns.hidden = true
    pageTurns.replaceChildren()
    if (!page || editing) return
    const { sections, pages } = library.data
    const bookSections = active(sections).filter(section => section.notebookId === notebookId)
    const bySection = Map.groupBy(active(pages), item => item.sectionId)
    const ordered = []
    for (const { item: section } of treeRows(bookSections, 8)) {
      if (section.kind === 'group') continue
      for (const { item } of treeRows(bySection.get(section.id) ?? [], 10)) ordered.push(item)
    }
    const index = ordered.findIndex(item => item.id === page.id)
    if (index < 0 || ordered.length < 2) return

    function turn(label, arrow, direction, target) {
      const content = el('span', { className: 'ntl-page-turn-label' },
        el('span', { className: 'ntl-page-turn-arrow', 'aria-hidden': 'true' }, arrow),
        el('span', { className: 'ntl-page-turn-text' }, label))
      return button(content, () => {
        select(target)
        titlebar.querySelector('h2')?.focus({ preventScroll: true })
      }, {
        className: 'ntl-page-turn', 'data-direction': direction, 'aria-label': label,
        title: target?.title, disabled: !target,
      })
    }
    pageTurns.append(
      turn(t('上一页'), '‹', 'previous', ordered[index - 1]),
      turn(t('下一页'), '›', 'next', ordered[index + 1]),
    )
    pageTurns.hidden = false
  }

  function renderPageBar(page) {
    const actions = editing ? [
      [t('插入两张卡片'), () => paper.insert({ kind: 'card', card: twoCard() })],
      [t('插入可点击流程图'), () => paper.insert({ kind: 'text', layout: 'auto', markdown: sampleFigureMarkdown('diagram') })],
      [t('插入科研图'), () => paper.insert({ kind: 'text', layout: 'auto', markdown: sampleFigureMarkdown('plot') })],
      [t('插入交互条形图'), () => paper.insert({ kind: 'text', layout: 'auto', markdown: sampleFigureMarkdown('bar') })],
      [t('重命名'), () => rename('pages', page)], [t('新建子页'), () => addPage(page.id)],
      [t('移动到分区'), () => changePageLocation(page, false)], [t('复制到分区'), () => changePageLocation(page, true)],
      [t('更改上级页面'), async () => {
        const siblings = active(library.data.pages).filter(item => item.id !== page.id && item.sectionId === page.sectionId)
        const parentId = await chooseDialog(t('移动为子页'), t('上级页面'), [['', t('移到顶层')], ...siblings.map(item => [item.id, item.title])])
        if (parentId !== undefined) library.edit(state => movePage(state, page.id, { sectionId: page.sectionId, parentId: parentId || null }), root)
      }],
      [t('插入笔记页链接'), async () => {
        const choices = active(library.data.pages).filter(item => item.id !== page.id)
        if (!choices.length) throw new Error(t('请先新建另一个页面。'))
        const target = await chooseDialog(t('插入笔记页链接'), t('目标页面'), choices.map(item => [item.id, item.title]))
        const linked = choices.find(item => item.id === target)
        if (linked && pageId === page.id) await paper.insert({ kind: 'text', text: linked.title, source: { pageId: linked.id, title: t('打开笔记页面') } })
      }],
      [t('编辑标签'), async () => {
        const text = await openDialog(t('编辑标签'), ({ body: content, actions, leave }) => {
          const input = el('input', { type: 'text', value: (page.tags ?? []).join('，'), 'aria-label': t('用逗号分隔标签') })
          content.append(el('label', {}, t('用逗号分隔标签'), input))
          actions.append(button(t('取消'), () => leave()), button(t('保存'), () => leave(input.value), { className: 'ntl-primary' }))
        })
        const current = selected()
        if (text !== undefined && current?.id === page.id) savePage({ ...current, tags: [...new Set(text.split(/[,，]/).map(tag => tag.trim()).filter(Boolean))] }, true)
      }],
      [t('识别图片或扫描页文字'), () => ocr(page)], [t('页面历史'), () => history(page)],
      [t('移到回收站'), () => trash('pages', page)],
    ] : []
    actions.push(
      [t('导出此页 PDF'), () => exportPdf([selected()], page.title)], [t('导出分区 PDF'), () => exportPdf(active(library.data.pages).filter(item => item.sectionId === page.sectionId), library.data.sections.find(item => item.id === page.sectionId)?.title ?? t('笔记'))],
      [t('导出 Markdown'), () => exportMarkdown(selected())],
    )
    if (page.background?.text) actions.unshift([t('选取 PDF 本页文字'), async () => {
      const selection = await openDialog(t('选取 PDF 本页文字'), ({ body: content, actions, leave }) => {
        const input = el('textarea', { rows: 12, value: page.background.text, readonly: '', 'aria-label': t('PDF 本页文字') })
        content.append(input)
        actions.append(button(t('取消'), () => leave()), button(t('预览选区'), () => {
          const text = input.value.slice(input.selectionStart, input.selectionEnd).trim()
          if (text) leave(text)
          else toast(t('请先选中要引用的文字。'), true)
        }, { className: 'ntl-primary' }))
      })
      if (selection && alive) preview([{ kind: 'text', text: selection, source: page.background.source,
        noteTarget: { pageId: page.id } }], 'context')
    }])
    const section = library.data.sections.find(item => item.id === page.sectionId)
    const tags = (page.tags ?? []).map(tag => el('span', { className: 'ntl-tag', title: tag, dir: 'auto' }, tag))
    const modeLabel = editing ? t('完成编辑') : t('编辑笔记')
    const toggle = button(editing ? t('完成') : t('编辑'), run(toggleEditing), {
      className: 'ntl-mode-toggle', 'aria-label': modeLabel, title: modeLabel, 'data-editing': editing ? '' : null,
    })
    const more = notebookMenu(actions)
    if (section || tags.length) more.querySelector('.ntl-menu-items').prepend(el('div', { className: 'ntl-page-meta' },
      section && el('strong', { dir: 'auto' }, section.title),
      tags.length ? el('div', { className: 'ntl-page-tags' }, ...tags) : null))
    titlebar.replaceChildren(el('h2', { title: page.title, dir: 'auto', tabindex: '-1' }, page.title),
      el('div', { className: 'ntl-page-actions' }, readingTools, toggle, more))
  }

  function renderPage(force = false) {
    onPageChange?.(pageId)
    const page = selected()
    paperRoot.dataset.ntlPage = page?.id ?? ''
    if (!page) {
      paper?.destroy()
      paper = undefined; mountedPage = undefined; editing = false
      titlebar.replaceChildren(el('h2', { tabindex: '-1' }, t('学习笔记')), notebookMenu([]))
      renderPageTurns()
      paperRoot.replaceChildren(el('div', { className: 'ntl-empty' },
        el('span', { className: 'ntl-empty-sheet', 'aria-hidden': 'true' }),
        el('h2', {}, t('这里还没有页面')),
        el('p', {}, getPending().length ? t('新建页面后即可放置摘录。') : t('拖入 PDF、Markdown 或 TXT，也可以一次选择多个文件。')),
        el('div', { className: 'ntl-empty-actions' }, emptyImport,
          button(t('新建页面'), run(() => addPage()), { className: 'ntl-mode-toggle' }))))
      placement.hidden = true
      return
    }
    if (mountedPage === page.id && !force) return
    if (mountedPage !== page.id) {
      paper?.destroy()
      editing = false
      paper = mountPaper(paperRoot, {
        page, controlsRoot: paperControls, readingToolsRoot: readingTools, editable: editing,
        onChange(next) { try { savePage(next) } catch (cause) { showError(cause) } },
        onAsk: materials => preview(materials, 'context'), onError: showError,
        onSource(source) {
          const linked = source.pageId && searchPages(library.data, '').find(item => item.page.id === source.pageId)?.page
          if (linked) { select(linked); return true }
          if (source.path || source.url) { Promise.resolve().then(() => openSource(source)).catch(showError); return true }
          toast(t('找不到关联页面。'), true)
          return true
        },
      })
      mountedPage = page.id
    } else paper.setPage(page)
    const restoreModeFocus = document.activeElement?.classList.contains('ntl-mode-toggle') &&
      titlebar.contains(document.activeElement)
    renderPageBar(page)
    renderPageTurns(page)
    if (restoreModeFocus) titlebar.querySelector('.ntl-mode-toggle').focus({ preventScroll: true })
    updatePlacement()
  }

  function renderStatus(update = {}) {
    const error = update.error ?? library.error
    toolbarImport.disabled = emptyImport.disabled = importing || libraryLocked || !library.data
    languagePicker.disabled = importing || applying || libraryLocked
    const text = busy || (libraryLocked ? t('正在恢复…') : update.pending ? t('待保存') : library.data ? t('本地保存') : t('正在载入…'))
    status.dataset.state = error ? 'error' : busy || libraryLocked || !library.data ? 'busy' : update.pending ? 'pending' : 'saved'
    const items = [el('span', { className: 'ntl-status-label' }, text)]
    if (currentImport) items.push(button(t('取消'), () => currentImport?.abort(), { 'aria-label': t('取消导入') }))
    if (error) items.push(el('span', { className: 'ntl-error' }, error.message))
    if (error?.status === 409) items.push(button(t('下载本窗口副本'), run(exportBackup)), button(t('重载'), run(async () => {
      if (await confirmDialog(t('重新载入'), t('重载会用磁盘上的版本替换本窗口尚未保存的编辑。'), t('重载'))) await library.load(true)
    })))
    else if (error) items.push(button(t('重试'), run(() => library.data ? library.save() : library.load(true))))
    status.replaceChildren(...items)
  }

  function updatePlacement() {
    placement.hidden = !selected() || !getPending().length
    if (!placement.hidden) requestPlacement()
  }

  const unsubscribe = library.subscribe(update => {
    if (!alive) return
    libraryLocked = Boolean(update.locked)
    if (update.structure) { reconcileSelection(); renderNavigation(); renderPage(true) }
    else if (update.source && update.source !== root && selected()) paper?.setPage(selected())
    renderStatus(update)
  }, {
    // Block refresh during conversion. Once the batch is staged, allow save()
    // to merge independent Agent edits while the import button stays disabled.
    canRefresh: () => !applying && !currentImport && !paper?.isInteracting() && !navigation.contains(document.activeElement),
  })
  const unsubscribePending = subscribePending(updatePlacement)
  const refresh = () => {
    if (document.visibilityState !== 'visible' || !root.getClientRects().length) return
    library.refresh().catch(() => {})
  }
  const refreshTimer = setInterval(refresh, 4000)
  document.defaultView.addEventListener('focus', refresh)
  function notebookMenu(pageActions) {
    const more = menu(t('页面操作'), [...pageActions,
      [t('新建页面'), () => addPage()],
      [t('在侧栏打开网页'), async () => { const url = await inputDialog(t('打开网页'), t('网页地址')); if (url) openWeb(url) }],
      ...(openPadNote ? [[t('连接 PadNote'), openPadNote]] : []),
      [importLabel, chooseImport],
      [t('打开在线 PDF'), importUrl], [t('导出可编辑备份'), exportBackup], [t('恢复备份'), restoreBackup], [t('回收站'), recycleBin],
      ...(updatePlugin ? [[t('检查插件更新'), () => {
        if (importing || libraryLocked) throw new Error(t('请等待导入或恢复完成后再更新。'))
        return updatePlugin()
      }]] : []),
    ], 'ntl-page-menu')
    more.querySelector('.ntl-menu-items').append(languagePicker)
    return more
  }
  toolbar.append(navigationToggle, toolbarImport, el('strong', { className: 'ntl-library-title' }, t('笔记目录')), titlebar)
  if (focusControl) toolbar.append(focusControl)
  library.load().then(() => {
    if (!alive) return
    reconcileSelection(); renderNavigation(); renderPage(true); renderStatus()
  }).catch(() => { if (alive) renderStatus() })
  return () => {
    alive = false
    currentImport?.abort()
    delete root.dataset.fileDrop
    layoutObserver.disconnect()
    modeObserver.disconnect()
    lifetime.abort()
    clearInterval(refreshTimer)
    document.defaultView.removeEventListener('focus', refresh)
    unsubscribe(); unsubscribePending()
    paper?.destroy()
    library.save().catch(() => {})
    root.replaceChildren()
  }
}
