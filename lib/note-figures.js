import { NOTE_FIGURE_FENCE } from './note-components.js'

export const FIGURE_JSON_LIMIT = 30_000
export const FIGURE_TONES = ['ink', 'blue', 'teal', 'orange', 'violet', 'gold', 'red', 'slate']
const FIGURE_STROKES = ['solid', 'dashed', 'dotted', 'none']
const FIGURE_MARKERS = ['dot', 'circle', 'diamond', 'square', 'triangle', 'none']
const FIGURE_ALIGNS = ['start', 'center', 'end']
const FIGURE_NODE_TONES = ['plain', 'soft', 'primary']

export const DIAGRAM_EXAMPLE = {
  type: 'diagram', title: 'Review a result',
  nodes: [
    { id: 'draft', label: 'Draft' }, { id: 'check', label: 'Check the evidence' },
    { id: 'publish', label: 'Save the result', tone: 'primary' }, { id: 'revise', label: 'Revise the draft', tone: 'soft' },
  ],
  edges: [
    { from: 'draft', to: 'check' }, { from: 'check', to: 'publish', label: 'Pass' },
    { from: 'check', to: 'revise', label: 'Revise' }, { from: 'revise', to: 'check', feedback: true, style: 'dashed' },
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

// A compact example of the narrative-plot features. It is also shown in the tool guide so an
// agent can discover the schema without reading the renderer source.
export const STORY_PLOT_EXAMPLE = {
  type: 'plot', mode: 'line', kicker: '多面板叙事图',
  title: '同一信号，两种读法', subtitle: '每个面板只回答一个问题，图例全图共用。',
  caption: '教学示意数据。步骤编号、统计量、注释与图形共同构成一条证据链。',
  x: { label: '时间', unit: 's', min: 0, max: 4, ticks: [0, 1, 2, 3, 4] },
  y: { label: '响应', min: 0, max: 1, show: false },
  panels: [
    {
      badge: '01', title: '先看整体趋势', stats: [{ symbol: '峰值', value: '0.80' }],
      series: [
        { label: '信号', tone: 'ink', smooth: true, width: 2.4, points: [[0, 0.05], [1, 0.52], [2, 0.8], [3, 0.42], [4, 0.12]] },
        { label: '阈值', tone: 'blue', stroke: 'dashed', points: [[0, 0.5], [4, 0.5]] },
      ],
      annotations: [{ text: '峰值', at: [2.25, 0.86], to: [2, 0.8], tone: 'orange' }],
    },
    {
      badge: '02', title: '再看信号与基线的差', stats: [{ symbol: '最大差', value: '0.70' }],
      series: [
        { label: '差值', tone: 'teal', smooth: true, fill: 0.24, width: 2.4, points: [[0, 0], [1, 0.42], [2, 0.7], [3, 0.32], [4, 0.02]] },
      ],
      marks: [{ kind: 'arrow', from: [2, 0.72], to: [3, 0.34], tone: 'orange' }],
    },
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

function optionalBoolean(value) {
  return value === undefined || typeof value === 'boolean' ? value : null
}

function optionalNumber(value, min, max) {
  return value === undefined || (Number.isFinite(value) && value >= min && value <= max) ? value : null
}

function tones(value) {
  return value === undefined || FIGURE_TONES.includes(value) ? value : null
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

function pair(value) {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) ? value : null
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
    const tone = node?.tone === undefined || FIGURE_NODE_TONES.includes(node.tone) ? node.tone : null
    return id && label && explanation !== null && tone !== null
      ? { id, label, explanation, ...(tone ? { tone } : {}) } : null
  })
  requireValue(nodes, 'A diagram needs 2–16 nodes with id and label. Node explanations and tone (plain, soft, primary) are optional.')
  const ids = new Set(nodes.map(node => node.id))
  requireValue(ids.size === nodes.length, 'Each diagram node needs a unique id.')
  const edges = items(input.edges, 1, 40, edge => {
    const from = caption(edge?.from, 48)
    const to = caption(edge?.to, 48)
    const label = optionalText(edge?.label, 32)
    const style = edge?.style === undefined || ['solid', 'dashed', 'dotted'].includes(edge.style) ? edge.style : null
    if (!ids.has(from) || !ids.has(to) || label === null || style === null ||
        (edge.feedback !== undefined && typeof edge.feedback !== 'boolean')) return null
    return { from, to, label, ...(edge.feedback ? { feedback: true } : {}), ...(style ? { style } : {}) }
  })
  requireValue(edges, 'A diagram needs 1–40 edges. Each edge must connect existing node ids and may specify a label, style (solid, dashed, dotted), and feedback.')
  return { nodes, edges }
}

function axis(value) {
  const label = caption(value?.label, 64)
  const unit = optionalText(value?.unit, 16)
  if (!label || unit === null) return null
  const min = value.min, max = value.max
  if ((min === undefined) !== (max === undefined) ||
      (min !== undefined && (!Number.isFinite(min) || !Number.isFinite(max) || min >= max))) return null
  const show = optionalBoolean(value.show)
  const grid = optionalBoolean(value.grid)
  let ticks
  if (value.ticks !== undefined) {
    if (!Array.isArray(value.ticks) || value.ticks.length < 2 || value.ticks.length > 9 ||
        !value.ticks.every(Number.isFinite) ||
        value.ticks.some((tick, index) => index > 0 && tick <= value.ticks[index - 1])) return null
    if (min !== undefined && value.ticks.some(tick => tick < min || tick > max)) return null
    ticks = value.ticks
  }
  if (show === null || grid === null) return null
  return {
    label, unit,
    ...(min !== undefined ? { min, max } : {}),
    ...(ticks !== undefined ? { ticks } : {}),
    ...(show !== undefined ? { show } : {}),
    ...(grid !== undefined ? { grid } : {}),
  }
}

function readSeries(entry, mode) {
  const label = caption(entry?.label, 64)
  const points = items(entry?.points, 1, 320, point => {
    if (!Array.isArray(point) || ![2, 4].includes(point.length) || !point.every(Number.isFinite)) return null
    return point.length === 2 || (point[2] <= point[1] && point[1] <= point[3]) ? point : null
  })
  if (!label || !points) return null
  const tone = tones(entry.tone)
  const stroke = entry.stroke === undefined || FIGURE_STROKES.includes(entry.stroke) ? entry.stroke : null
  const marker = entry.marker === undefined || FIGURE_MARKERS.includes(entry.marker) ? entry.marker : null
  const fill = entry.fill === undefined || entry.fill === false ? undefined
    : entry.fill === true ? 0.2
      : Number.isFinite(entry.fill) && entry.fill > 0 && entry.fill <= 1 ? entry.fill : null
  const smooth = optionalBoolean(entry.smooth)
  const legend = optionalBoolean(entry.legend)
  const width = optionalNumber(entry.width, 0.5, 8)
  const markerSize = optionalNumber(entry.markerSize, 2, 14)
  if ([tone, stroke, marker, fill, smooth, legend, width, markerSize].includes(null)) return null
  return {
    label, points: mode === 'line' ? points.toSorted((a, b) => a[0] - b[0]) : points,
    ...(tone ? { tone } : {}),
    ...(stroke ? { stroke } : {}),
    ...(fill !== undefined ? { fill } : {}),
    ...(smooth ? { smooth } : {}),
    ...(marker ? { marker } : {}),
    ...(markerSize !== undefined ? { markerSize } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(legend === false ? { legend: false } : {}),
  }
}

function readMarks(value) {
  return items(value, 0, 18, mark => {
    const kind = mark?.kind
    const tone = tones(mark?.tone)
    const opacity = optionalNumber(mark?.opacity, 0, 1)
    const label = optionalText(mark?.label, 36)
    if (tone === null || opacity === null || label === null) return null
    if (kind === 'vline' || kind === 'hline') {
      if (!Number.isFinite(mark.value)) return null
      return { kind, value: mark.value, ...(label ? { label } : {}), ...(tone ? { tone } : {}), ...(opacity !== undefined ? { opacity } : {}) }
    }
    if (kind === 'arrow') {
      const from = pair(mark.from), to = pair(mark.to)
      if (!from || !to || (from[0] === to[0] && from[1] === to[1])) return null
      return { kind, from, to, ...(label ? { label } : {}), ...(tone ? { tone } : {}), ...(opacity !== undefined ? { opacity } : {}) }
    }
    if (kind === 'band') {
      if (!['x', 'y'].includes(mark.axis) || !Number.isFinite(mark.from) || !Number.isFinite(mark.to) || mark.from >= mark.to) return null
      return { kind, axis: mark.axis, from: mark.from, to: mark.to, ...(label ? { label } : {}), ...(tone ? { tone } : {}), ...(opacity !== undefined ? { opacity } : {}) }
    }
    return null
  })
}

function readAnnotations(value) {
  return items(value, 0, 8, note => {
    const text = caption(note?.text, 120)
    const at = pair(note?.at)
    const to = note?.to === undefined ? undefined : pair(note.to)
    const tone = tones(note?.tone)
    const align = note?.align === undefined || FIGURE_ALIGNS.includes(note.align) ? note.align : null
    if (!text || !at || (note?.to !== undefined && !to) || tone === null || align === null) return null
    return { text, at, ...(to ? { to } : {}), ...(tone ? { tone } : {}), ...(align ? { align } : {}) }
  })
}

function readStats(value) {
  return items(value, 0, 5, stat => {
    const symbol = optionalText(stat?.symbol, 16)
    const valueText = caption(stat?.value, 28)
    const tone = tones(stat?.tone)
    if (symbol === null || !valueText || tone === null) return null
    return { ...(symbol ? { symbol } : {}), value: valueText, ...(tone ? { tone } : {}) }
  })
}

function readPanel(panel, mode) {
  const badge = optionalText(panel?.badge, 8)
  const title = caption(panel?.title, 88)
  const series = panel?.series === undefined ? null
    : items(panel.series, 1, 8, entry => readSeries(entry, mode))
  const marks = panel?.marks === undefined ? undefined : readMarks(panel.marks)
  const annotations = panel?.annotations === undefined ? undefined : readAnnotations(panel.annotations)
  const stats = panel?.stats === undefined ? undefined : readStats(panel.stats)
  if (badge === null || !title || !series || marks === null || annotations === null || stats === null) return null
  return {
    ...(badge ? { badge } : {}), title, series,
    ...(stats !== undefined ? { stats } : {}),
    ...(marks !== undefined ? { marks } : {}),
    ...(annotations !== undefined ? { annotations } : {}),
  }
}

function validateUniqueLabels(series, where) {
  requireValue(new Set(series.map(entry => entry.label)).size === series.length, `Give each series a distinct label within ${where}.`)
}

function plot(input) {
  const x = axis(input.x), y = axis(input.y)
  requireValue(x && y, 'Specify x and y axes with labels and optional units. Axis min/max must both be finite with min < max; ticks must be 2–9 strictly increasing finite values.')
  const mode = input.mode ?? 'line'
  requireValue(['line', 'scatter'].includes(mode), 'Plot mode must be line or scatter.')
  const hasPanels = input.panels !== undefined
  if (input.series !== undefined) requireValue(Array.isArray(input.series) && input.series.every(entry => entry?.mode === undefined),
    'Set the top-level mode to line or scatter. Each series supplies its label and points.')
  if (!hasPanels) {
    const series = items(input.series, 1, 6, entry => readSeries(entry, mode))
    requireValue(series, 'Add 1–6 named series of [x,y] or [x,y,low,high] points. Use finite values with low ≤ y ≤ high.')
    validateUniqueLabels(series, 'the plot')
    const marks = input.marks === undefined ? undefined : readMarks(input.marks)
    const annotations = input.annotations === undefined ? undefined : readAnnotations(input.annotations)
    requireValue(marks !== null && annotations !== null, 'Check the optional marks and annotations: marks need valid coordinates, annotations need text and at:[x,y].')
    return {
      x, y, mode, series,
      ...(marks !== undefined ? { marks } : {}),
      ...(annotations !== undefined ? { annotations } : {}),
    }
  }
  requireValue(input.series === undefined, 'Use either top-level series (single plot) or panels, not both.')
  const panels = items(input.panels, 2, 5, panel => readPanel(panel, mode))
  requireValue(panels, 'A narrative plot needs 2–5 panels. Each panel needs a title and 1–8 series; badge, stats, marks, and annotations are optional.')
  for (const [index, panel] of panels.entries()) validateUniqueLabels(panel.series, `panel ${index + 1}`)
  return { x, y, mode, panels }
}

const readers = new Map([['flow', flow], ['bar', bar], ['diagram', diagram], ['plot', plot]])

export function readNoteFigure(source) {
  if (typeof source !== 'string' || source.length > FIGURE_JSON_LIMIT) return { error: `Figure JSON must fit within ${FIGURE_JSON_LIMIT.toLocaleString('en-US')} characters.` }
  let input
  try { input = JSON.parse(source) } catch { return { error: 'The figure fence must contain valid JSON.' } }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Use type diagram, plot, flow, or bar.' }
  try {
    const read = requireValue(readers.get(input.type), 'Use type diagram, plot, flow, or bar.')
    const title = requireValue(caption(input.title, 120), 'Give the figure a title up to 120 characters.')
    const description = optionalText(input.caption, 700)
    const kicker = optionalText(input.kicker, 48)
    const subtitle = optionalText(input.subtitle, 280)
    requireValue(description !== null && kicker !== null && subtitle !== null,
      'Use plain-text kicker (up to 48), subtitle (up to 280), and caption (up to 700) strings.')
    return { figure: {
      type: input.type, title,
      ...(kicker ? { kicker } : {}),
      ...(subtitle ? { subtitle } : {}),
      ...read(input),
      ...(description ? { caption: description } : {}),
    } }
  } catch (cause) {
    return { error: cause.message }
  }
}

export function noteFigureMarkdown(figure, validatedSource) {
  // Normalization adds defaults (e.g. axis units) and can expand short numbers.
  // Keep a valid input at the size boundary readable on the next render.
  const json = JSON.stringify(figure)
  const source = json.length > FIGURE_JSON_LIMIT && validatedSource ? validatedSource.trim() : json
  return ['```' + NOTE_FIGURE_FENCE, source, '```'].join('\n')
}
