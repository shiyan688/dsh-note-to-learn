import { FIGURE_CANVAS } from './figure-canvas.js'

const maxIssues = 16
const maxFigureSuggestions = 6
const maxPreviewWidth = 820
const previewHeight = 1320
const overlap = 84
const diagramTopics = /流程|架构|分支|并行路径|回环|反馈回路|\b(?:pipeline|workflow|architecture|branches|feedback loop|data flow)\b/iu
const plotTopics = /曲线|收敛|时间序列|趋势|误差范围|散点|随时间|\b(?:convergence|training curve|trajectory|trend|over time|time series|scatter)\b/iu

function visualSections(editor, adjacentFigure) {
  const nodes = Array.from(editor.children)
  return nodes.flatMap((heading, index) => {
    if (!heading.matches('h2, h3')) return []
    const title = heading.textContent.trim()
    const type = diagramTopics.test(title) ? 'diagram' : plotTopics.test(title) ? 'plot' : ''
    if (!type) return []
    const end = nodes.findIndex((node, i) => i > index &&
      node.matches(heading.tagName === 'H2' ? 'h1, h2' : 'h1, h2, h3'))
    const body = nodes.slice(index + 1, end === -1 ? nodes.length : end)
    if ((end === -1 && adjacentFigure) || !body.some(node => node.textContent.trim()) || body.some(node =>
      node.matches('.nl-note-figure') || node.querySelector('.nl-note-figure'))) return []
    return [{ type, title, heading }]
  })
}

export function paperReviewSlice(width, height, part, displayScale = 1) {
  const scale = Math.min(displayScale, 1, maxPreviewWidth / width)
  const sliceHeight = Math.floor(previewHeight / scale)
  const step = sliceHeight - Math.ceil(overlap / scale)
  const partCount = 1 + Math.max(0, Math.ceil((height - sliceHeight) / step))
  const top = (part - 1) * step
  return { part, partCount, step, top, height: Math.max(0, Math.min(sliceHeight, height - top)), scale }
}

export function inspectPaper(sheet, slice, supplemental) {
  const edge = sheet.getBoundingClientRect()
  const scale = edge.width / sheet.offsetWidth
  const result = { renderedFormulas: 0, figures: 0, issueCount: 0, issues: [] }
  const figureSuggestions = []

  function partFor(node) {
    const y = (node.getBoundingClientRect().top - edge.top) / scale
    return Math.max(1, Math.min(slice.partCount, 1 + Math.floor(y / slice.step)))
  }

  function noteIssue(block, node, kind, detail, source = '') {
    result.issueCount++
    if (result.issues.length >= maxIssues) return
    result.issues.push({
      blockId: block.dataset.id, kind, detail: detail.slice(0, 260),
      ...(source ? { source: source.trim().slice(0, 180) } : {}), part: partFor(node),
    })
  }

  function checkMath(block, editor, formulas, visible) {
    for (const failed of formulas.querySelectorAll('.katex-error, merror, .nl-paper-math-delimiter-error')) {
      const node = visible ? failed : editor
      if (failed.matches('.nl-paper-math-delimiter-error')) {
        noteIssue(block, node, 'math_delimiter', 'Close the LaTeX delimiter.', failed.dataset.source)
      } else {
        noteIssue(block, node, 'formula_error',
          failed.getAttribute('title') || 'The formula could not render as math.', failed.textContent)
      }
    }
  }

  for (const block of sheet.querySelectorAll('.nl-paper-block')) {
    const editor = block.querySelector('.nl-paper-edit:not([hidden]), .nl-two-card')
    if (!editor) continue
    result.renderedFormulas += editor.querySelectorAll('math:not(:has(merror))').length
    result.figures += editor.querySelectorAll('.nl-note-figure').length + Number(editor.matches('.nl-two-card'))
    checkMath(block, editor, editor, true)
    const sourcePreview = supplemental.get(block.dataset.id)
    if (sourcePreview) checkMath(block, editor, sourcePreview, false)
    for (const failed of editor.querySelectorAll('.nl-figure-error')) {
      noteIssue(block, failed, 'figure_error', failed.dataset.detail || 'Fix the note-figure JSON so the interactive figure can render.')
    }
    if (figureSuggestions.length < maxFigureSuggestions) {
      const adjacentFigure = block.nextElementSibling?.querySelector('.nl-paper-markdown-preview:not([hidden])')
        ?.firstElementChild?.matches('.nl-note-figure')
      for (const { type, title, heading } of visualSections(editor, adjacentFigure).slice(0, maxFigureSuggestions - figureSuggestions.length)) {
        figureSuggestions.push({ type, blockId: block.dataset.id, heading: title.slice(0, 180), part: partFor(heading) })
      }
    }
    for (const wrapper of editor.querySelectorAll('.nl-paper-display-math, .nl-paper-formula[data-display="block"]')) {
      if (wrapper.scrollWidth <= wrapper.clientWidth + 2) continue
      const source = wrapper.querySelector('annotation')?.textContent ?? wrapper.textContent
      noteIssue(block, wrapper, 'formula_overflow', 'Split the display equation across lines with an aligned environment.', source)
    }
    if (editor.scrollWidth > editor.clientWidth + 2) {
      noteIssue(block, editor, 'content_overflow', 'Some content extends past the text column. Check wide formulas, code, and tables.')
    }
    const bounds = editor.getBoundingClientRect()
    if (bounds.bottom > edge.bottom + 2 || bounds.right > edge.right + 2 || bounds.left < edge.left - 2) {
      noteIssue(block, editor, 'content_overflow', 'The paper clips part of this content block.')
    }
  }
  if (figureSuggestions.length) result.figureSuggestions = figureSuggestions
  return result
}

export async function capturePaperView(sheet, css, slice, ink) {
  const doc = sheet.ownerDocument
  const win = doc.defaultView
  const { offsetWidth: width, offsetHeight: height } = sheet
  const clone = sheet.cloneNode(true)
  clone.style.transform = 'none'
  // The host supplies KaTeX typography. The image document only has the paper
  // stylesheet, so carry over the resolved sizes before laying out any math.
  const mathSelector = '.katex, math'
  const liveMath = sheet.querySelectorAll(mathSelector)
  clone.querySelectorAll(mathSelector).forEach((node, index) => {
    const style = win.getComputedStyle(liveMath[index])
    for (const property of ['font-family', 'font-size', 'font-style', 'font-weight', 'line-height']) {
      node.style.setProperty(property, style.getPropertyValue(property))
    }
  })
  const drawings = sheet.querySelectorAll(FIGURE_CANVAS)
  clone.querySelectorAll(FIGURE_CANVAS).forEach((canvas, index) => {
    const image = doc.createElement('img')
    image.className = canvas.className
    image.setAttribute('aria-hidden', 'true')
    image.alt = ''
    image.src = drawings[index].toDataURL()
    canvas.replaceWith(image)
  })
  clone.querySelectorAll('.nl-paper-move, .nl-paper-resize, .nl-paper-markdown-toggle, .nl-paper-selection, [hidden]').forEach(node => node.remove())
  const inkLayer = clone.querySelector('.nl-paper-ink')
  if (ink) {
    const image = doc.createElement('img')
    image.className = inkLayer.className
    image.src = ink.toDataURL()
    inkLayer.replaceWith(image)
  } else inkLayer.remove()
  const values = sheet.querySelectorAll('textarea:not([hidden])')
  clone.querySelectorAll('textarea').forEach((field, index) => { field.textContent = values[index].value })

  const root = doc.createElement('div')
  root.className = 'nl-paper'
  const theme = win.getComputedStyle(sheet)
  for (const name of ['--ntl-ink', '--ntl-surface', '--ntl-muted', '--ntl-rail', '--ntl-line', '--ntl-font']) {
    root.style.setProperty(name, theme.getPropertyValue(name))
  }
  const style = doc.createElement('style')
  style.textContent = css
  root.append(style, clone)
  const html = new win.XMLSerializer().serializeToString(root)
  const outWidth = Math.ceil(width * slice.scale)
  const outHeight = Math.ceil(slice.height * slice.scale)
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + outWidth + '" height="' + outHeight +
    '" viewBox="0 ' + slice.top + ' ' + width + ' ' + slice.height + '" preserveAspectRatio="none">' +
    '<foreignObject width="' + width + '" height="' + height + '">' + html + '</foreignObject></svg>'
  const image = new win.Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()

  const canvas = doc.createElement('canvas')
  canvas.width = outWidth
  canvas.height = outHeight
  const context = canvas.getContext('2d')
  context.drawImage(image, 0, 0)
  if (!context.getImageData(0, 0, 1, 1).data[3]) throw new Error('Empty paper preview')
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode the paper preview')), 'image/png')
  })
}
