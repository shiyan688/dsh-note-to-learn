import { randomUUID } from 'node:crypto'

const previewUnavailable = (message, result) => ({ status: 'unavailable', message, ...result })
const connectedFor = 8_000
const issueKinds = new Set(['math_delimiter', 'formula_error', 'formula_overflow', 'figure_error', 'content_overflow'])

export function readPreviewMetadata(value) {
  const { part, partCount, review } = value ?? {}
  const natural = n => Number.isSafeInteger(n) && n >= 0
  if (!natural(part) || !part || !natural(partCount) || !partCount ||
      !natural(review?.renderedFormulas) || !natural(review?.figures) || !natural(review?.issueCount) ||
      !Array.isArray(review.issues) || review.issues.length > 16 || review.issues.length > review.issueCount) return null
  const issues = []
  for (const issue of review.issues) {
    if (!issueKinds.has(issue?.kind) || typeof issue.blockId !== 'string' || typeof issue.detail !== 'string' ||
        !natural(issue.part) || issue.part < 1 || issue.part > partCount) return null
    issues.push({
      kind: issue.kind, blockId: issue.blockId.slice(0, 200), detail: issue.detail.slice(0, 260), part: issue.part,
      ...(typeof issue.source === 'string' ? { source: issue.source.slice(0, 180) } : {}),
    })
  }
  const next = { renderedFormulas: review.renderedFormulas, figures: review.figures, issueCount: review.issueCount, issues }
  if (Array.isArray(review.figureSuggestions)) {
    next.figureSuggestions = review.figureSuggestions.slice(0, 6).filter(item => item &&
      ['diagram', 'plot'].includes(item.type) && typeof item.heading === 'string' && typeof item.blockId === 'string' &&
      natural(item.part) && item.part > 0 && item.part <= partCount).map(item => ({
        type: item.type, blockId: item.blockId.slice(0, 200), heading: item.heading.slice(0, 180), part: item.part,
      }))
  }
  const layout = {}
  if (natural(value.viewportWidth) && value.viewportWidth > 0 && value.viewportWidth <= 32768 &&
      ['visible-note', 'last-note', 'sidebar', 'fallback'].includes(value.viewportSource)) {
    layout.viewportWidth = value.viewportWidth
    layout.viewportSource = value.viewportSource
  }
  if (natural(value.renderedWidth) && value.renderedWidth > 0 && value.renderedWidth <= 32768) layout.renderedWidth = value.renderedWidth
  return { part, partCount, ...layout, review: next }
}

export function createNotePreviews() {
  const jobs = new Map()
  const clients = new Map()
  function claimed(sessionId, id) {
    const job = jobs.get(id)
    return job?.sessionId === sessionId && job.claimed
  }

  return {
    connected(sessionId) {
      return Date.now() - (clients.get(sessionId) ?? 0) < connectedFor
    },
    request(sessionId, page, signal, options) {
      signal?.throwIfAborted()
      const id = randomUUID()
      return new Promise(resolve => {
        const job = {
          sessionId,
          page,
          options,
          claimed: false,
          finish(data) {
            if (!jobs.delete(id)) return
            clearTimeout(timer)
            signal?.removeEventListener('abort', cancel)
            resolve(data)
          },
        }
        const cancel = () => job.finish()
        const timer = setTimeout(cancel, 12_000)
        timer.unref?.()
        jobs.set(id, job)
        signal?.addEventListener('abort', cancel, { once: true })
      })
    },
    take(sessionId) {
      const now = Date.now()
      for (const [client, seen] of clients) if (now - seen >= connectedFor) clients.delete(client)
      clients.set(sessionId, now)
      for (const [id, job] of jobs) {
        if (job.sessionId !== sessionId || job.claimed) continue
        job.claimed = true
        return { id, page: job.page, ...job.options }
      }
      return null
    },
    claimed,
    complete(sessionId, id, data) {
      if (claimed(sessionId, id)) jobs.get(id).finish(data)
    },
    clear() {
      for (const job of jobs.values()) job.finish()
      clients.clear()
    },
  }
}

export async function renderNotePreview(page, exec, getService, previews, { part = 1, auto = false } = {}) {
  const agent = exec.agent
  const session = agent?.session
  const sessionId = session?.header?.id ?? session?.id
  const route = session?.requestHeader?.()?.config
  const provider = route?.provider ?? agent?.options?.provider
  const model = route?.model ?? agent?.options?.model
  if (!sessionId || (auto && !previews.connected(sessionId))) {
    return previewUnavailable('Open this session in DSH Desktop or web, then use note_read with preview: true to run the render review.')
  }
  const llm = getService('llm')
  const attachments = getService('attachments')

  let imageUnavailable
  if (!llm || !provider || !model || !attachments?.imageLimits?.mediaTypes?.includes('image/png')) {
    imageUnavailable = 'An image-capable model and PNG attachment support are required for the preview image.'
  } else {
    try {
      const info = await llm.resolveModelInfo(provider, model, exec.signal)
      if (!info?.inputModalities?.includes('image')) {
        imageUnavailable = 'The active model does not accept images. Use an image-capable model to inspect the preview visually.'
      }
    } catch {
      exec.signal?.throwIfAborted()
      imageUnavailable = 'DSH could not check image support for the active model.'
    }
  }
  let metadata
  try {
    const result = await previews.request(sessionId, page, exec.signal, { part, image: !imageUnavailable })
    exec.signal?.throwIfAborted()
    if (result === null) return previewUnavailable('DSH could not render this page. Retry the render review.')
    if (!result) return previewUnavailable('The session needs a connected DSH Desktop or web view to render the note preview. Open this session and retry.')
    const data = Buffer.isBuffer(result) ? result : result.data
    if (!Buffer.isBuffer(result)) metadata = result.metadata
    if (metadata && part > metadata.partCount) {
      return previewUnavailable('This part is outside the rendered page. Use previewPart between 1 and partCount.', metadata)
    }
    if (imageUnavailable) return previewUnavailable(imageUnavailable, metadata)
    if (!data?.byteLength) return previewUnavailable('DSH could not capture the rendered page image. The render diagnostics are available.', metadata)
    const { maxImageBytes, maxMessageImageBytes } = attachments.imageLimits
    if (data.byteLength > Math.min(maxImageBytes, maxMessageImageBytes)) {
      return previewUnavailable('The rendered note preview exceeds the session attachment size limit.', metadata)
    }
    const { attachmentId, mediaType, bytes, width, height, originalDimensions } = await attachments.saveImage({
      data, mediaType: 'image/png', name: 'note-preview.png',
    })
    return {
      status: 'ready',
      ...metadata,
      attachment: { attachmentId, mediaType, bytes, width, height, name: 'note-preview.' + mediaType.slice('image/'.length),
        ...(originalDimensions ? { originalDimensions } : {}) },
    }
  } catch {
    exec.signal?.throwIfAborted()
    return previewUnavailable('DSH could not attach the rendered preview. Retry the preview before reporting that the layout was verified.', metadata)
  }
}
