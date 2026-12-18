import { createFigureCanvas } from './figure-canvas.js'
import { drawFigureLabel } from './figure-draw.js'
import { applyFigureTheme, readFigureTheme, watchFigureTheme } from './figure-theme.js'
import { t } from './i18n.js'
function layersFor({ nodes, edges }) {
  const outgoing = new Map(nodes.map(node => [node.id, []]))
  const feedback = new Set()
  for (const edge of edges) {
    outgoing.get(edge.from).push(edge)
    if (edge.feedback) feedback.add(edge)
  }
  const active = new Set(), done = new Set(), order = []
  function visit(id) {
    if (done.has(id)) return
    active.add(id)
    for (const edge of outgoing.get(id)) {
      if (active.has(edge.to)) feedback.add(edge)
      if (!feedback.has(edge)) visit(edge.to)
    }
    active.delete(id)
    done.add(id)
    order.push(id)
  }
  for (const node of nodes) visit(node.id)
  const level = new Map(nodes.map(node => [node.id, 0]))
  for (const id of order.reverse()) {
    for (const edge of outgoing.get(id)) {
      if (!feedback.has(edge)) level.set(edge.to, Math.max(level.get(edge.to), level.get(id) + 1))
    }
  }
  const layers = []
  for (const node of nodes) (layers[level.get(node.id)] ??= []).push(node)
  return { layers, level, outgoing, feedback }
}

function drawEdge(ctx, from, to, { side, feedback, active, lane, theme, style, width }) {
  const color = active ? theme.colors.blue : theme.muted
  ctx.save()
  ctx.lineWidth = active ? 2.1 : 1.35
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.globalAlpha = active ? 0.95 : 0.68
  ctx.setLineDash(style === 'dotted' ? [1.5, 4] : style === 'dashed' || feedback ? [5, 4] : [])
  ctx.beginPath()
  let endX, endY, labelX, labelY, labelAlign = 'center'
  if (side) {
    const start = from === to ? from.midY + 8 : from.midY
    endX = to.right
    endY = from === to ? to.midY - 8 : to.midY
    const r = Math.min(14, Math.max(0, (lane - from.right) / 2))
    ctx.moveTo(from.right, start)
    ctx.bezierCurveTo(from.right + r, start, lane, start, lane, start - Math.sign(start - endY) * Math.min(12, Math.abs(start - endY) / 2))
    ctx.lineTo(lane, endY + Math.sign(start - endY) * Math.min(12, Math.abs(start - endY) / 2))
    ctx.bezierCurveTo(lane, endY, to.right + r, endY, endX, endY)
    labelX = Math.min(width - 2, lane + 4)
    labelY = (start + endY) / 2
    labelAlign = 'end'
  } else {
    const middle = (from.bottom + to.top) / 2
    endX = to.midX
    endY = to.top
    ctx.moveTo(from.midX, from.bottom)
    ctx.bezierCurveTo(from.midX, middle, endX, middle, endX, endY - 1)
    labelX = (from.midX + endX) / 2 + 8
    labelY = middle
    labelAlign = 'start'
  }
  ctx.stroke()
  ctx.setLineDash([])
  ctx.beginPath()
  if (side) {
    ctx.moveTo(endX, endY)
    ctx.lineTo(endX + 8, endY - 4)
    ctx.lineTo(endX + 8, endY + 4)
  } else {
    ctx.moveTo(endX, endY)
    ctx.lineTo(endX - 4, endY - 8)
    ctx.lineTo(endX + 4, endY - 8)
  }
  ctx.closePath()
  ctx.fill()
  ctx.restore()
  return { labelX, labelY, labelAlign, active }
}

export function mountDiagram(root, figure) {
  const doc = root.ownerDocument
  const { layers, level, outgoing, feedback } = layersFor(figure)
  const surface = doc.createElement('div')
  surface.className = 'nl-diagram-surface'
  surface.setAttribute('role', 'group')
  surface.setAttribute('aria-label', t('流程步骤'))
  const routes = new Set(figure.edges.filter(edge => feedback.has(edge) || level.get(edge.to) > level.get(edge.from) + 1))
  surface.toggleAttribute('data-side-routes', routes.size > 0)
  const buttons = new Map()
  const labels = new Map(figure.nodes.map(node => [node.id, node.label]))
  let selected = figure.nodes[0].id
  const detail = doc.createElement('div')
  detail.className = 'nl-figure-detail nl-diagram-detail'
  detail.setAttribute('aria-live', 'polite')
  const title = doc.createElement('strong')
  const explanation = doc.createElement('p')
  const connections = doc.createElement('p')
  connections.className = 'nl-diagram-connections'
  detail.append(title, explanation, connections)
  for (const layer of layers) {
    const row = doc.createElement('div')
    row.className = 'nl-diagram-level'
    for (const node of layer) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'nl-paper-button nl-figure-control nl-diagram-node'
      button.dataset.tone = node.tone ?? 'soft'
      button.textContent = node.label
      button.addEventListener('click', () => choose(node))
      buttons.set(node.id, button)
      row.append(button)
    }
    surface.append(row)
  }
  const redraw = createFigureCanvas(surface, (ctx, width, height) => {
    const rect = surface.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const theme = readFigureTheme(root)
    applyFigureTheme(root, theme)
    if (root.isConnected) watchFigureTheme(root, redraw)
    const sx = width / rect.width, sy = height / rect.height
    const boxes = new Map([...buttons].map(([id, button]) => {
      const box = button.getBoundingClientRect()
      return [id, {
        right: (box.right - rect.left) * sx,
        top: (box.top - rect.top) * sy,
        bottom: (box.bottom - rect.top) * sy,
        midX: (box.left + box.width / 2 - rect.left) * sx,
        midY: (box.top + box.height / 2 - rect.top) * sy,
      }]
    }))
    const notes = []
    figure.edges.forEach((edge, index) => {
      const position = drawEdge(ctx, boxes.get(edge.from), boxes.get(edge.to), {
        side: routes.has(edge), feedback: feedback.has(edge), active: edge.from === selected,
        lane: width - 10 - 8 * (index % 3), theme, style: edge.style, width,
      })
      if (edge.label) notes.push({ ...position, label: edge.label })
    })
    for (const { labelX, labelY, labelAlign, label: text, active } of notes) {
      // Keep the edge label legible without drawing over the node cards. For labels
      // on the right-hand feedback lanes the text is placed just to the lane's left.
      const colour = active ? theme.colors.blue : theme.muted
      if (labelAlign === 'start') {
        drawFigureLabel(ctx, text, labelX, labelY, 'start', colour, theme.bg,
          '600 12px ' + theme.fontFamily, { maxX: width - 4, minX: 4, minY: 2, maxY: height - 2, opacity: 0.96, height: 13 })
        continue
      }
      const approx = Math.min(170, Math.max(18, text.length * 12))
      const centreX = Math.max(approx / 2 + 4, Math.min(width - approx / 2 - 4, labelX))
      drawFigureLabel(ctx, text, centreX, labelY, 'center', colour, theme.bg,
        '600 12px ' + theme.fontFamily, { maxX: width - 4, minX: 4, minY: 2, maxY: height - 2, opacity: 0.96, height: 13 })
    }
  })
  function choose(node) {
    selected = node.id
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === selected))
    title.textContent = node.label
    explanation.textContent = node.explanation || ''
    explanation.hidden = !node.explanation
    const targets = outgoing.get(node.id).map(edge => edge.label ? edge.label + ' → ' + labels.get(edge.to) : labels.get(edge.to))
    connections.textContent = targets.length ? t('下一步 {0}', targets.join(' · ')) : ''
    connections.hidden = !targets.length
    detail.hidden = !node.explanation
    redraw()
  }
  root.append(surface, detail)
  choose(figure.nodes[0])
}
