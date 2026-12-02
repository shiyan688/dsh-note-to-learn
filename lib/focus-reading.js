import { t } from './i18n.js'

// Keep the host's original reader and composer mounted. The layout marks are
// temporary and scoped to this session, including when two right panes exist.
const materialPath = 'data-ntl-material-path'
const composerPath = 'data-ntl-compose-path'

function readingAnchor(surface) {
  const first = surface.querySelector('.nl-paper-viewport, [data-pdf-page]')
  if (!first) return
  let scroller = first
  while (scroller !== surface && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement
  }
  const top = scroller.getBoundingClientRect().top + 8
  const items = scroller.querySelectorAll('.nl-paper-prose :is(p,h1,h2,h3,h4,table,figure), .nl-paper-block, [data-pdf-page]')
  let anchor
  for (const item of items) {
    const box = item.getBoundingClientRect()
    if (box.height && box.top <= top && box.bottom > top) anchor = item
  }
  const box = anchor?.getBoundingClientRect()
  const fraction = box ? (top - box.top) / box.height : 0
  const oldTop = scroller.scrollTop
  return () => {
    if (!scroller.isConnected) return
    const next = anchor?.isConnected && anchor.getBoundingClientRect()
    scroller.scrollTop = next ? scroller.scrollTop + next.top + fraction * next.height - scroller.getBoundingClientRect().top - 8 : oldTop
  }
}

export function createFocusReader(document, mounted) {
  const win = document.defaultView
  const listeners = new Set()
  let active = null, cleanup, animation
  function publish() { for (const listener of listeners) listener() }
  function restoreAfterResize(restore) {
    win.cancelAnimationFrame(animation)
    if (restore) animation = win.requestAnimationFrame(() => { animation = win.requestAnimationFrame(restore) })
  }
  function exit() {
    if (!active) return
    const restore = active.surface.isConnected && readingAnchor(active.surface)
    active = null
    cleanup()
    cleanup = undefined
    restoreAfterResize(restore)
    publish()
  }
  function toggle(surface, sessionId) {
    if (active?.surface === surface) { exit(); return }
    exit()
    const column = surface?.closest('[data-rightbar-col]')
    const frame = column?.parentElement
    const panel = surface?.closest('[data-sidebar-right-session]')
    const chat = [...(frame?.querySelectorAll('[data-conversation-session][data-conversation-content]') ?? [])]
      .find(node => node.dataset.conversationSession === sessionId && !column.contains(node) && !node.closest('[hidden]'))
    const seat = chat?.querySelector('[data-composer-seat]')
    if (!seat || !panel || panel.dataset.sidebarRightSession !== sessionId || mounted.getSnapshot() !== sessionId)
      throw new Error(t('请先在当前会话打开笔记或 PDF。'))
    const center = [...frame.children].find(child => child.contains(seat))
    const marked = []
    function mark(node, name) { node.setAttribute(name, ''); marked.push([node, name]) }
    const restore = readingAnchor(surface)
    const chatScroll = seat.closest('[data-conversation-scroll]')
    const chatTop = chatScroll?.scrollTop ?? 0
    const atBottom = chatScroll && chatScroll.scrollHeight - chatScroll.clientHeight - chatTop < 4
    mark(frame, 'data-ntl-reading-frame')
    mark(center, 'data-ntl-reading-chat')
    mark(surface, 'data-ntl-reading-surface')
    for (let node = surface.parentElement; node && node !== column; node = node.parentElement) mark(node, materialPath)
    for (let node = seat.parentElement; node && node !== frame; node = node.parentElement) mark(node, composerPath)
    const resize = () => {
      const height = Math.ceil(seat.getBoundingClientRect().height)
      if (height) frame.style.setProperty('--ntl-dock-height', height + 'px')
    }
    const observer = new win.ResizeObserver(resize)
    observer.observe(seat)
    const verify = () => {
      if (!surface.isConnected || !seat.isConnected || mounted.getSnapshot() !== sessionId ||
        surface.closest('[hidden], [inert], [aria-hidden="true"]') || !panel.hasAttribute('data-sidebar-right-open') && !surface.closest('[data-dockkit-float]')) exit()
    }
    const mutation = new win.MutationObserver(verify)
    mutation.observe(frame, { childList:true, subtree:true, attributes:true, attributeFilter:['hidden','inert','aria-hidden','data-sidebar-right-open'] })
    const off = mounted.subscribe(verify)
    cleanup = () => {
      observer.disconnect(); mutation.disconnect(); off?.()
      for (const [node, name] of marked) node.removeAttribute(name)
      frame.style.removeProperty('--ntl-dock-height')
      if (chatScroll?.isConnected) chatScroll.scrollTop = atBottom ? chatScroll.scrollHeight : chatTop
    }
    active = { surface, sessionId, seat, since:Date.now() }
    resize(); restoreAfterResize(restore); publish()
  }
  return {
    toggle, exit, get: () => active,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    dispose() { exit(); win.cancelAnimationFrame(animation); listeners.clear() },
  }
}
