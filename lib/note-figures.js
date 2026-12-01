import { NOTE_FIGURE_FENCE } from './note-components.js'

export const DIAGRAM_EXAMPLE = {
  type: 'diagram', title: 'Review a result',
  nodes: [
    { id: 'draft', label: 'Draft' }, { id: 'check', label: 'Check the evidence' },
    { id: 'publish', label: 'Save the result' }, { id: 'revise', label: 'Revise the draft' },
  ],
  edges: [
    { from: 'draft', to: 'check' }, { from: 'check', to: 'publish', label: 'Pass' },
    { from: 'check', to: 'revise', label: 'Revise' }, { from: 'revise', to: 'check', feedback: true },
  ],
}

export const PLOT_EXAMPLE = {
  type: 'plot', mode: 'line', title: 'Response over time', caption: 'Illustrative values.',
  x: { label: 'Time', unit: 's' }, y: { label: 'Response', unit: '%' },
  series: [
    { label: 'Condition A', points: [[0, 0], [1, 38, 31, 45], [2, 63, 57, 69], [3, 78]] },
    { label: 'Condition B', points: [[0, 0], [1, 22], [2, 41], [3, 52]] },
  ],
}

function caption(value, limit) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text && text.length <= limit ? text : null
}

function optionalText(value, limit) {
  if (value === undefined) return ''
  return typeof value === 'string' && value.trim().length <= limit ? value.trim() : null
}

function items(value, min, max, read) {
  if (!Array.isArray(value) || value.length < min || value.length > max) return null
  const result = value.map(read)
  return result.includes(null) ? null : result
}

function requireValue(value, detail) {
  if (!value) throw new Error(detail)
  return value
}

function flow(input) {
  const steps = items(input.steps, 2, 8, step => {
    const label = caption(step?.label, 64)
    const explanation = optionalText(step?.explanation, 480)
    if (!label || explanation === null) return null
    if (step.visual === undefined) return explanation ? { label, explanation } : null
    const groups = items(step.visual?.groups, 1, 4, group => {
      const from = items(group?.from, 1, 4, value => caption(value, 40))
      const to = caption(group?.to, 40)
      return from && to ? { from, to } : null
    })
    const operator = optionalText(step.visual?.operator, 12)
    requireValue(groups && operator !== null, 'Each step visual needs 1–4 groups with 1–4 short input labels in from, one result in to, and an optional short operator.')
    return { label, ...(explanation ? { explanation } : {}), visual: { groups, ...(operator ? { operator } : {}) } }
  })
  return { steps: requireValue(steps, 'A flow needs 2–8 labeled steps, each with a visual or an explanation.') }
}

function bar(input) {
  const labels = items(input.labels, 1, 8, label => caption(label, 48))
  const unit = optionalText(input.unit, 16)
  requireValue(labels && unit !== null, 'A bar chart needs 1–8 labels and an optional unit up to 16 characters.')
  const scenarios = items(input.scenarios, 1, 4, entry => {
    const label = caption(entry?.label, 64)
    const explanation = optionalText(entry?.explanation, 480)
    const values = items(entry?.values, labels.length, labels.length, value =>
      Number.isFinite(value) && value >= 0 ? value : null)
    return label && values && explanation !== null ? { label, values, explanation } : null
  })
  requireValue(scenarios, 'Every scenario needs a label and one nonnegative finite value for every category.')
  const highest = Math.max(...scenarios.flatMap(scenario => scenario.values))
  const max = input.max ?? (highest || 1)
  requireValue(Number.isFinite(max) && max > 0 && max >= highest,
    'The shared bar scale must be positive and at least as large as every bar.')
  return { labels, scenarios, unit, max }
}

function diagram(input) {
  const nodes = items(input.nodes, 2, 16, node => {
    const id = caption(node?.id, 48)
    const label = caption(node?.label, 64)
    const explanation = optionalText(node?.explanation, 480)
    return id && label && explanation !== null ? { id, label, explanation } : null
  })
  requireValue(nodes, 'A diagram needs 2–16 nodes with id and label. Node explanations are optional.')
  const ids = new Set(nodes.map(node => node.id))
  requireValue(ids.size === nodes.length, 'Each diagram node needs a unique id.')
  const edges = items(input.edges, 1, 40, edge => {
    const from = caption(edge?.from, 48)
    const to = caption(edge?.to, 48)
    const label = optionalText(edge?.label, 32)
    if (!ids.has(from) || !ids.has(to) || label === null ||
        (edge.feedback !== undefined && typeof edge.feedback !== 'boolean')) return null
    return { from, to, label, ...(edge.feedback ? { feedback: true } : {}) }
  })
  requireValue(edges, 'A diagram needs 1–40 edges. Each edge must connect existing node ids and may specify a label and feedback.')
  return { nodes, edges }
}

function axis(value) {
  const label = caption(value?.label, 64)
  const unit = optionalText(value?.unit, 16)
  return label && unit !== null ? { label, unit } : null
}

function plot(input) {
  const x = axis(input.x), y = axis(input.y)
  requireValue(x && y, 'Specify x and y axes with labels and optional units.')
  const mode = input.mode ?? 'line'
  requireValue(['line', 'scatter'].includes(mode), 'Plot mode must be line or scatter.')
  if (Array.isArray(input.series)) requireValue(input.series.every(entry => entry?.mode === undefined),
    'Set the top-level mode to line or scatter. Each series supplies its label and points.')
  const series = items(input.series, 1, 6, entry => {
    const label = caption(entry?.label, 64)
    const points = items(entry?.points, 1, 250, point => {
      if (!Array.isArray(point) || ![2, 4].includes(point.length) || !point.every(Number.isFinite)) return null
      return point.length === 2 || (point[2] <= point[1] && point[1] <= point[3]) ? point : null
    })
    return label && points ? { label, points: mode === 'line' ? points.toSorted((a, b) => a[0] - b[0]) : points } : null
  })
  requireValue(series, 'Add 1–6 named series of [x,y] or [x,y,low,high] points. Use finite values with low ≤ y ≤ high.')
  requireValue(new Set(series.map(entry => entry.label)).size === series.length, 'Give each series a distinct label.')
  return { x, y, mode, series }
}

const readers = new Map([['flow', flow], ['bar', bar], ['diagram', diagram], ['plot', plot]])

export function readNoteFigure(source) {
  if (typeof source !== 'string' || source.length > 12_000) return { error: 'Figure JSON must fit within 12,000 characters.' }
  let input
  try { input = JSON.parse(source) } catch { return { error: 'The figure fence must contain valid JSON.' } }
  try {
    const read = requireValue(readers.get(input?.type), 'Use type diagram, plot, flow, or bar.')
    const title = requireValue(caption(input.title, 100), 'Give the figure a title up to 100 characters.')
    const description = optionalText(input.caption, 480)
    requireValue(description !== null, 'The optional figure caption must contain up to 480 characters.')
    return { figure: { type: input.type, title, ...read(input), ...(description ? { caption: description } : {}) } }
  } catch (cause) {
    return { error: cause.message }
  }
}

export function noteFigureMarkdown(figure) {
  return ['```' + NOTE_FIGURE_FENCE, JSON.stringify(figure), '```'].join('\n')
}
