import { reviewPaperPage } from './paper.js'

// A session can have two docked panes. Prefer the note's own pane and retain its
// last measured size while the reader switches back to a source or to chat.
export function createPreviewViewport(document) {
  const last = new Map()
  const readers = new Map()
  function measure(element) {
    if (!element || element.closest('[hidden], [aria-hidden="true"]')) return
    const box = element.getBoundingClientRect()
    if (box.width > 0 && box.height > 0) return { viewportWidth: Math.round(box.width), viewportHeight: Math.round(box.height) }
  }
  return {
    observe(session, root) {
      const pane = root.querySelector('.ntl-paper-root')
      readers.set(pane, session)
      const observer = new document.defaultView.ResizeObserver(() => {
        const size = measure(pane)
        if (size) last.set(session, size)
      })
      observer.observe(pane)
      return () => { observer.disconnect(); readers.delete(pane) }
    },
    get(session, pageId) {
      const panes = [...readers].filter(([, id]) => id === session).map(([pane]) => pane)
      for (const pane of [panes.find(pane => pane.dataset.ntlPage === pageId), ...panes]) {
        const size = measure(pane?.querySelector('.nl-paper-viewport'))
        if (size) {
          last.set(session, size)
          return { ...size, viewportSource: 'visible-note' }
        }
      }
      if (last.has(session)) return { ...last.get(session), viewportSource: 'last-note' }
      const panel = [...document.querySelectorAll('[data-sidebar-right-panel][data-sidebar-right-open]')]
        .find(node => node.dataset.sidebarRightSession === session)
      const sidebar = measure(panel)
      return sidebar ? { ...sidebar, viewportSource: 'sidebar' } : { viewportWidth: 420, viewportSource: 'fallback' }
    },
  }
}

export function connectNotePreviews(document, mounted, css, viewport = createPreviewViewport(document)) {
  let disconnect

  function connect() {
    disconnect?.()
    const session = mounted.getSnapshot()
    if (!session) return

    const controller = new AbortController()
    const { signal } = controller
    const query = new URLSearchParams({ session })
    let timer
    const fetchPreview = (route, params, options) => fetch(`/api/dsh-note-to-learn/${route}?${params}`, {
      credentials: 'same-origin', signal, ...options,
    })
    async function poll() {
      try {
        const response = await fetchPreview('preview-job', query)
        if (!response.ok) return
        const job = await response.json()
        if (!job || signal.aborted) return
        const result = new URLSearchParams({ session, id: job.id })
        let body
        try {
          const { viewportWidth, viewportHeight, viewportSource } = viewport.get(session, job.page.id)
          const { blob, ...metadata } = await reviewPaperPage(document, job.page, {
            part: job.part, image: job.image, css, viewportWidth, viewportHeight,
          })
          body = new FormData()
          body.set('metadata', JSON.stringify({ ...metadata, viewportWidth, viewportSource }))
          if (blob) body.set('image', blob, 'note-preview.png')
        } catch { /* An empty result signals a rendering failure. */ }
        if (!signal.aborted) await fetchPreview('preview-result', result, { method: 'POST', body })
      } catch { /* The view or host may disconnect between requests. */ }
      finally {
        if (!signal.aborted) timer = setTimeout(poll, 2000)
      }
    }
    disconnect = () => { controller.abort(); clearTimeout(timer) }
    poll()
  }

  const unsubscribe = mounted.subscribe(connect)
  connect()
  return () => { unsubscribe(); disconnect?.() }
}
