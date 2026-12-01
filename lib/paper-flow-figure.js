import { createFigureCanvas } from './figure-canvas.js'
import { t } from './i18n.js'

function node(doc, tag, className, label) {
  const el = doc.createElement(tag)
  el.className = className
  if (label !== undefined) el.textContent = label
  return el
}

// The text stays in the document for keyboard/screen-reader access, printing and zoom.
// Only the connecting strokes are painted. The shared canvas helper also paints offscreen previews.
function branch(doc, group, operator) {
  const box = node(doc, 'div', 'nl-flow-branch')
  const ins = node(doc, 'div', 'nl-flow-inputs')
  const inputs = group.from.map((label, index) => {
    if (index && operator) ins.append(node(doc, 'span', 'nl-flow-operator', operator))
    const source = node(doc, 'span', 'nl-flow-input', label)
    ins.append(source)
    return source
  })
  const result = node(doc, 'span', 'nl-flow-result', group.to)
  box.append(ins, result)
  createFigureCanvas(box, (ctx, width, height) => {
    const rect = box.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const sx = width / rect.width, sy = height / rect.height
    const target = result.getBoundingClientRect()
    const x = (target.left + target.width / 2 - rect.left) * sx
    const y = (target.top - rect.top) * sy - 2
    ctx.strokeStyle = ctx.fillStyle = '#48766d'
    ctx.lineWidth = 1.8
    ctx.lineCap = 'round'
    for (const el of inputs) {
      const start = el.getBoundingClientRect()
      const px = (start.left + start.width / 2 - rect.left) * sx
      const py = (start.bottom - rect.top) * sy + 1
      const middle = py + (y - py) * .53
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.bezierCurveTo(px, middle, x, middle, x, y - 3)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x - 3.7, y - 5.5)
    ctx.lineTo(x + 3.7, y - 5.5)
    ctx.closePath()
    ctx.fill()
  })
  return box
}

export function mountFlowSteps(root, figure) {
  const doc = root.ownerDocument
  const list = node(doc, 'ol', 'nl-flow-steps')
  list.setAttribute('aria-label', t('流程步骤'))
  const detail = node(doc, 'details', 'nl-flow-notes')
  const summary = node(doc, 'summary', '', t('说明'))
  const content = node(doc, 'p', 'nl-figure-detail')
  detail.append(summary, content)
  const buttons = []
  const rows = []
  function choose(index) {
    rows.forEach((row, i) => {
      row.classList.toggle('is-current', i === index)
      buttons[i].setAttribute('aria-pressed', String(i === index))
    })
    const step = figure.steps[index]
    content.textContent = step.explanation || ''
    detail.hidden = !step.explanation
  }
  for (const [i, step] of figure.steps.entries()) {
    const row = node(doc, 'li', 'nl-flow-step')
    const button = node(doc, 'button', 'nl-paper-button nl-figure-control nl-flow-step-title', step.label)
    button.type = 'button'
    button.addEventListener('click', () => choose(i))
    row.append(button)
    const visual = node(doc, 'div', 'nl-flow-visual')
    const groups = step.visual?.groups ?? [{ from: [i ? figure.steps[i - 1].label : t('起点')], to: step.label }]
    visual.setAttribute('role', 'img')
    visual.setAttribute('aria-label', groups.map(group => group.from.join(step.visual?.operator || ' · ') + ' → ' + group.to).join(' / '))
    // A narrow sidebar wraps independent branches as units, keeping their arrows attached.
    visual.style.setProperty('--nl-flow-groups', groups.length)
    for (const group of groups) visual.append(branch(doc, group, step.visual?.operator))
    row.append(visual)
    rows.push(row)
    buttons.push(button)
    list.append(row)
  }
  root.append(list, detail)
  choose(0)
}
