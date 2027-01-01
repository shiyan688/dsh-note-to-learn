import { getLanguage, subscribeLanguage, t } from './i18n.js'
import { installCapture } from './capture.js'
import { createDraftBridge, noteDirectory, openPdfSource, sourceLabel } from './dsh.js'
import { createPadNoteControls } from './padnote-client.js'
import { showPluginUpdate } from './plugin-update.js'
import { createLibrary } from './library-client.js'
import { mountNotebook } from './notebook-view.js'
import { connectNotePreviews, createPreviewViewport } from './note-preview-client.js'
import { button, element as el, openDialog, toast } from './note-ui.js'
import { suggestQuestion } from './suggestions.js'
import { createFocusReader } from './focus-reading.js'
import { latestReadingAnswer, readingChat, readingDestination, storeReadingAnswer } from './reading-answer.js'
import { renderPaperMarkdown } from './paper-layout.js'
import focusCss from './focus-reading.css'
import paperCss from './paper.css'
import clientCss from './client.css'

const name = 'dsh-note-to-learn'

function prepareAssistantClip(material) {
  if (material.kind !== 'text' || material.source?.role !== 'assistant') return material
  const markdown = material.markdown || material.text
  return { ...material, text: markdown, markdown, layout: 'auto', originalText: material.text }
}

function previewNotePlacement(materials) {
  const draft = materials.map(prepareAssistantClip)
  return openDialog(t('添加到学习笔记'), ({ body, actions, leave }) => {
    const urls = new Set()
    const list = el('div', { className: 'ntl-materials' })
    const cancel = button(t('取消'), () => leave())
    const accept = button(t('选择放置位置'), () => {
      if (draft.length) leave(draft)
    }, { className: 'ntl-primary' })
    const cleanup = () => { for (const url of urls) URL.revokeObjectURL(url) }
    function draw() {
      cleanup()
      urls.clear()
      list.replaceChildren()
      accept.disabled = draft.length === 0
      draft.forEach((material, index) => {
        const materialTitle = sourceLabel(material.source) || (material.kind === 'image' ? t('图片') : t('文字'))
        const action = button(t('移除'), () => { draft.splice(index, 1); draw() }, { 'aria-label': t('移除第 {0} 项', index + 1) })
        const card = el('div', { className: 'ntl-material' }, el('div', { className: 'ntl-dialog-row' }, el('strong', {}, materialTitle), action))
        if (material.kind === 'image') {
          const src = material.blob ? URL.createObjectURL(material.blob) : material.dataUrl
          if (material.blob) urls.add(src)
          card.append(el('img', { src, alt: material.name ?? t('选区截图') }))
        } else if (material.kind === 'text') {
          const text = el('textarea', { rows: Math.min(10, Math.max(3, (material.text.match(/\n/g)?.length ?? 0) + 2)), value: material.text, 'aria-label': t('第 {0} 项摘录', index + 1) })
          text.addEventListener('input', () => { material.text = text.value; if (material.markdown !== undefined) material.markdown = text.value })
          card.append(text)
        }
        list.append(card)
      })
    }
    body.closest('dialog').addEventListener('close', cleanup, { once: true })
    body.append(list)
    actions.append(cancel, accept)
    draw()
  })
}

function mountPlugin(ctx, React) {
  const h = React.createElement
  const libraries = new Map()
  const previewViewport = createPreviewViewport(document)
  const pending = new Map()
  const listeners = new Map()
  const draftQueue = new Map()
  const getSessionId = () => ctx.sidebarRight.mounted.getSnapshot()
  const reader = createFocusReader(document, ctx.sidebarRight.mounted)
  const bridge = createDraftBridge(ctx, { React, document, getSessionId })
  const padnote = createPadNoteControls(bridge, ctx.sidebarRight.mounted)
  async function prepareUpdate() {
    if (await padnote.hasPendingTasks()) throw new Error(t('请等待 PadNote 任务结束或取消任务后再更新。'))
    await Promise.all([...libraries.values()].map(library => library.save()))
  }
  const report = message => toast(message?.message ?? String(message), true)
  const needActive = sessionId => {
    if (!sessionId || getSessionId() !== sessionId) throw new Error(t('当前会话已切换，请重新选择材料。'))
  }

  function setPending(sessionId, items) {
    if (items.length) pending.set(sessionId, items)
    else pending.delete(sessionId)
    for (const listener of listeners.get(sessionId) ?? []) listener()
  }
  function subscribePending(sessionId, listener) {
    const subscriptions = listeners.get(sessionId) ?? new Set()
    subscriptions.add(listener)
    listeners.set(sessionId, subscriptions)
    return () => {
      subscriptions.delete(listener)
      if (!subscriptions.size) listeners.delete(sessionId)
    }
  }
  function openWeb(url) {
    const address = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) {
      throw new Error(t('请输入 HTTP 或 HTTPS 网页地址。'))
    }
    ctx.sidebarRight.openTab('browser', { params: { url: address.href }, preferNewPane: true })
  }
  async function openNotes() {
    if (ctx.layout.panelInfo.getSnapshot().activePanelId) {
      ctx.layout.selectPanel(null)
      // The right sidebar mounts with the conversation on the next render.
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }
    if (!getSessionId()) { toast(t('请先打开一个 DSH 会话。'), true); return }
    ctx.sidebarRight.openTab(name)
  }

  function focusButton(surface, sessionId) {
    const control = button('', () => {
      try { reader.toggle(surface, sessionId) } catch (cause) { report(cause) }
    }, { className:'ntl-focus-toggle' })
    const update = () => {
      const active = reader.get()?.surface === surface
      const label = t(active ? '退出专注模式' : '进入专注模式')
      control.textContent = label
      control.title = control.ariaLabel = label
      control.setAttribute('aria-pressed', String(active))
    }
    update()
    const unsubscribe = reader.subscribe(update)
    return { control, dispose() {
      unsubscribe()
      if (reader.get()?.surface === surface) reader.exit()
    } }
  }

  function PdfFocus({ absolutePath, sessionId }) {
    const owner = React.useRef(null)
    React.useSyncExternalStore(subscribeLanguage, getLanguage)
    const active = React.useSyncExternalStore(reader.subscribe, reader.get)
    React.useEffect(() => () => {
      if (owner.current && reader.get()?.surface === owner.current) reader.exit()
      owner.current = null
    }, [absolutePath, sessionId])
    if (!/\.pdf$/i.test(absolutePath)) return null
    const pressed = Boolean(active && active.surface === owner.current)
    const label = t(pressed ? '退出专注模式' : '进入专注模式')
    return h('button', {
      className: 'ntl-focus-toggle', type: 'button', title: label, 'aria-label': label, 'aria-pressed': pressed,
      onClick(event) {
        // The toolbar can mount before the host has finished loading the PDF.
        owner.current = event.currentTarget.closest('[data-textpreview-state], [data-document-preview]')
        try { reader.toggle(owner.current, sessionId) } catch (cause) { report(cause) }
      },
    }, label)
  }

  const noSubscription = () => () => {}
  const noSnapshot = () => undefined
  const workspaceList = ctx.get('workspaces')?.list
  const subscribeWorkspaces = listener => workspaceList.subscribe(listener)
  function useNoteDirectory(useSessions, sessionId) {
    const session = useSessions(state => state.byId[sessionId])
    return React.useSyncExternalStore(
      workspaceList && session && !session.cwd ? subscribeWorkspaces : noSubscription,
      () => noteDirectory(session, sessionId, session?.cwd ? undefined : workspaceList?.getSnapshot()),
    )
  }
  function ReadingAnswer({ active, sessionId, useConversation, useSessions }) {
    const view = useConversation(state => state.views.get('chat'))
    const chat = readingChat(view)
    // Streaming can replace the current node without changing the order.
    React.useSyncExternalStore(chat?.source?.subscribe ?? noSubscription, chat?.source?.getSnapshot ?? noSnapshot)
    const workspace = useNoteDirectory(useSessions, sessionId)
    const question = chat?.nodes.findLast(node => node.kind === 'user' || node.kind === 'steering')
    const watermark = React.useRef(question?.seq ?? -1)
    const reply = latestReadingAnswer(chat, watermark.current)
    const target = React.useMemo(() => readingDestination(active.surface, question), [active, question?.seq])
    const [collapsedQuestion, setCollapsedQuestion] = React.useState(null)
    const [saved, setSaved] = React.useState(null)
    const [busy, setBusy] = React.useState(false)
    const collapsed = reply?.question === collapsedQuestion
    const rendered = React.useMemo(() => !collapsed && reply?.text ? renderPaperMarkdown(reply.text) : '', [collapsed, reply?.text])
    if (!reply || (question.time && question.time < active.since)) return null
    const key = sessionId + '/' + reply.key
    async function saveReply() {
      if (busy || !workspace || !target) return
      setBusy(true)
      try {
        if (!libraries.has(workspace)) libraries.set(workspace, createLibrary(workspace))
        const library = libraries.get(workspace)
        await library.load()
        needActive(sessionId)
        library.edit(state => storeReadingAnswer(state, target, reply.text, key), null, true)
        await library.save()
        setSaved(key)
        toast(t('已写入笔记。'))
      } catch (cause) { report(cause) } finally { setBusy(false) }
    }
    return h('section', { className: 'ntl-reading-answer', 'aria-label': t('本次回答') },
      h('header', {}, h('strong', {}, t('本次回答')),
        h('button', { type: 'button', 'aria-expanded': !collapsed,
          onClick: () => setCollapsedQuestion(collapsed ? null : reply.question) }, t(collapsed ? '展开' : '收起'))),
      !collapsed && h('div', { className: 'nl-paper-prose ntl-answer-text', dangerouslySetInnerHTML: { __html: rendered } }),
      !collapsed && h('footer', {},
        h('button', { type: 'button', disabled: busy || !workspace || !reply.complete || saved === key || !target,
          onClick: saveReply }, t(saved === key ? '已写入笔记' : '写入笔记')),
        h('button', { type: 'button', onClick: () => active.seat.querySelector('[data-composer-input]')?.focus() }, t('追问'))))
  }
  function AnswerDock(props) {
    const active = React.useSyncExternalStore(reader.subscribe, reader.get)
    return active?.sessionId === props.sessionId ? h(ReadingAnswer, { ...props, active, key: active.since }) : null
  }

  function queueDraft(materials, sessionId) {
    needActive(sessionId)
    const previous = draftQueue.get(sessionId)
    const clips = materials.filter(item => item.kind !== 'text' || item.text.trim())
    if (!clips.length) throw new Error(t('请选择有内容的文字或图片。'))
    const operation = { completion: undefined }
    bridge.clearSuggestion(sessionId)
    operation.completion = (previous?.completion ?? Promise.resolve()).then(async () => {
      const added = []
      try {
        for (const clip of clips) {
          needActive(sessionId)
          await bridge.add(clip, sessionId, { quote: clip.editableDraft !== true })
          added.push(clip)
        }
        toast(added.length === 1 ? t('已加入当前草稿。') : t('已加入 {0} 项材料。', added.length))
      } catch (cause) {
        if (added.length) toast(t('已加入 {0} 项材料。', added.length))
        report(cause)
      } finally {
        if (draftQueue.get(sessionId) === operation) {
          draftQueue.delete(sessionId)
          if (added.length && getSessionId() === sessionId) {
            const question = added.find(clip => typeof clip.suggestedQuestion === 'string')?.suggestedQuestion
            bridge.suggest(question ?? suggestQuestion(added), sessionId)
          }
        }
      }
    }).catch(report)
    draftQueue.set(sessionId, operation)
    return operation.completion
  }

  async function useMaterials(materials, action, sessionId) {
    try {
      needActive(sessionId)
      if (action === 'context') return await queueDraft(materials, sessionId)
      const choice = await previewNotePlacement(materials)
      if (!choice) return
      needActive(sessionId)
      const clips = choice.filter(item => item.kind !== 'text' || item.text.trim())
      if (!clips.length) throw new Error(t('请保留一项文字或图片。'))
      setPending(sessionId, [...(pending.get(sessionId) ?? []), ...clips])
      await openNotes()
    } catch (cause) { report(cause) }
  }

  function Tab(props) {
    const { sessionId } = props
    const container = React.useRef(null)
    const lastPage = React.useRef(null)
    const language = React.useSyncExternalStore(subscribeLanguage, getLanguage)
    const workspace = useNoteDirectory(props.useSessions, sessionId)
    React.useEffect(() => {
      if (!container.current || !workspace) return undefined
      if (!libraries.has(workspace)) libraries.set(workspace, createLibrary(workspace))
      const focus = focusButton(container.current,sessionId)
      const unmount = mountNotebook(container.current, {
        focusControl:focus.control,
        library: libraries.get(workspace), preview: (materials, action) => useMaterials(materials, action, sessionId),
        startupPageId: lastPage.current?.sessionId === sessionId && lastPage.current.workspace === workspace ? lastPage.current.pageId : undefined,
        onPageChange: pageId => { lastPage.current = { sessionId, workspace, pageId } },
        getPending: () => pending.get(sessionId) ?? [], setPending: items => setPending(sessionId, items),
        subscribePending: listener => subscribePending(sessionId, listener),
        openWeb(url) { needActive(sessionId); openWeb(url) },
        openPadNote() { needActive(sessionId); return padnote.show(workspace, sessionId) },
        updatePlugin: () => showPluginUpdate(ctx, prepareUpdate),
        openSource(source) {
          needActive(sessionId)
          return source.path ? openPdfSource(ctx.sidebarRight, document, sessionId, source) : openWeb(source.url)
        },
      })
      const unobserve = previewViewport.observe(sessionId, container.current)
      return () => { focus.dispose(); unobserve(); unmount() }
    }, [sessionId, workspace, language])
    return h('div', { className: 'ntl-host', ref: container }, workspace ? null : t('请先打开 DSH 工作区。'))
  }

  ctx.effect(() => {
    const styles = el('style', { 'data-dsh-note-to-learn': '' }, clientCss, paperCss, focusCss)
    document.head.append(styles)
    const stopPreviews = connectNotePreviews(document, ctx.sidebarRight.mounted, paperCss, previewViewport)
    const dispose = installCapture({
      document,
      getContext() { const sessionId = getSessionId(); return sessionId ? { sessionId } : undefined },
      onClip(clip, action, context) { return useMaterials([clip], action, context.sessionId) },
      reportError: report,
    })
    return () => { padnote.dispose(); reader.dispose(); stopPreviews(); dispose(); bridge.dispose(); styles.remove() }
  })
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: name, kind: name, title: () => t('学习笔记'),
    guide: [],
  }))
  ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({ name: 'sidebar.right.pane.tab', key: name }, Tab))
  ctx.slots.inject('sidebar.right.tab.document.actions', () => ctx.slots.register({name:'sidebar.right.tab.document.actions',id:name},PdfFocus))
  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({name:'conversation.input.dock',id:name},AnswerDock))
  function Launcher({ children, wide }) {
    React.useSyncExternalStore(subscribeLanguage, getLanguage)
    return h(React.Fragment,null,children,h('button', { className:'ntl-launch',type:'button','aria-label':t('学习笔记'),title:t('学习笔记'),
      onClick:() => openNotes().catch(report) },
      h('span',{className:'ntl-launch-book','aria-hidden':true}),wide && h('span',{},t('学习笔记'))))
  }
  ctx.slots.inject('sidebar.session.action', () => ctx.slots.register({ name:'sidebar.session.action',id:name,order:48 },Launcher))
}

window.__ModuleLoader__.load({
  id: name,
  factory(require) {
    const React = require('react')
    return { name, inject: ['slots', 'layout', 'sidebarRight', 'sidebarRightTabs'], apply: ctx => mountPlugin(ctx, React) }
  },
})
