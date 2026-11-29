import { createFigureCanvas } from './figure-canvas.js'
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

function drawEdge(ctx, from, to, { side, feedback, active, lane }) {
  const color = active ? '#22666b' : '#829099'
  ctx.lineWidth = active ? 1.9 : 1.35
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.setLineDash(feedback ? [5, 3] : [])
  ctx.beginPath()
  let x, y, labelX, labelY
  if (side) {
    const start = from === to ? from.midY + 8 : from.midY
    x = to.right
    y = from === to ? to.midY - 8 : to.midY
    ctx.moveTo(from.right, start)
    ctx.lineTo(lane, start)
    ctx.lineTo(lane, y)
    ctx.lineTo(x, y)
    labelX = lane - 8
    labelY = (start + y) / 2
  } else {
    const middle = (from.bottom + to.top) / 2
    x = to.midX
    y = to.top
    ctx.moveTo(from.midX, from.bottom)
    ctx.bezierCurveTo(from.midX, middle, x, middle, x, y)
    labelX = (from.midX + x) / 2
    labelY = middle
  }
  ctx.stroke()
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(x, y)
  if (side) {
    ctx.lineTo(x + 8, y - 4)
    ctx.lineTo(x + 8, y + 4)
  } else {
    ctx.lineTo(x - 4, y - 8)
    ctx.lineTo(x + 4, y - 8)
  }
  ctx.closePath()
  ctx.fill()
  return { labelX, labelY }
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
  detail.className = 'nl-figure-detail'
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
      button.textContent = node.label
      button.addEventListener('click', () => choose(node))
      buttons.set(node.id, button)
      row.append(button)
    }
    surface.append(row)
  }

  const redraw = createFigureCanvas(surface, (ctx, width, height) => {
    const rect = surface.getBoundingClientRect()
    const sx = width / rect.width, sy = height / rect.height
    const boxes = new Map([...buttons].map(([id, button]) => {
      const box = button.getBoundingClientRect()
      return [id, { right: (box.right - rect.left) * sx, top: (box.top - rect.top) * sy,
        bottom: (box.bottom - rect.top) * sy, midX: (box.left + box.width / 2 - rect.left) * sx,
        midY: (box.top + box.height / 2 - rect.top) * sy }]
    }))
    const notes = []
    figure.edges.forEach((edge, index) => {
      const position = drawEdge(ctx, boxes.get(edge.from), boxes.get(edge.to), {
        side: routes.has(edge), feedback: feedback.has(edge), active: edge.from === selected,
        lane: width - 7 - 7 * (index % 3),
      })
      if (edge.label) notes.push({ ...position, label: edge.label })
    })
    ctx.font = '14px system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    for (const { labelX, labelY, label } of notes) {
      const textWidth = Math.max(1, Math.min(width - 10, 148, Math.ceil(ctx.measureText(label).width)))
      const x = Math.max(textWidth / 2 + 4, Math.min(width - textWidth / 2 - 4, labelX))
      ctx.fillStyle = '#fff'
      ctx.fillRect(x - textWidth / 2 - 3, labelY - 9, textWidth + 6, 18)
      ctx.fillStyle = '#475660'
      ctx.fillText(label, x, labelY, textWidth)
    }
  })

  function choose(node) {
    selected = node.id
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === selected))
    title.textContent = node.label
    explanation.textContent = node.explanation
    explanation.hidden = !node.explanation
    const targets = outgoing.get(node.id).map(edge => edge.label ? edge.label + ' → ' + labels.get(edge.to) : labels.get(edge.to))
    connections.textContent = targets.length ? t('下一步 {0}', targets.join(' · ')) : ''
    connections.hidden = !targets.length
    redraw()
  }

  root.append(surface, detail)
  choose(figure.nodes[0])
}
