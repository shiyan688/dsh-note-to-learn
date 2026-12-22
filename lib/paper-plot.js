// An editorial, data-driven plot renderer. It keeps the original single-series
// plot working, and adds small-multiple panels, direct annotations, tone-driven
// styling, smooth curves and filled layers for explanatory figures.
import { createFigureCanvas } from './figure-canvas.js'
import { drawFigureLabel } from './figure-draw.js'
import { applyFigureTheme, readFigureTheme } from './figure-theme.js'
import { getLanguage, t } from './i18n.js'

const nlpDefaultTones = ['blue', 'teal', 'orange', 'violet', 'gold', 'slate', 'red', 'ink']
function nlpNice(min, max, count) {
  const span = max - min
  if (!(span > 0)) return null
  const rough = span / Math.max(1, count - 1)
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const ratio = rough / magnitude
  const step = (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 2.5 ? 2.5 : ratio <= 5 ? 5 : 10) * magnitude
  const first = Math.floor(min / step + 1e-9)
  const last = Math.ceil(max / step - 1e-9)
  const divisions = last - first
  if (!Number.isFinite(divisions) || divisions < 1 || divisions > 12) return null
  const ticks = []
  // Compute the zero tick from its integer index instead of cancelling two floats.
  for (let index = 0; index <= divisions; index++) ticks.push(Number(((first + index) * step).toPrecision(12)))
  return { min: ticks[0], max: ticks.at(-1), ticks }
}

function nlpScale(values, axis) {
  let min, max, ticks
  if (axis.min !== undefined) {
    min = axis.min
    max = axis.max
  } else {
    const finite = values.filter(Number.isFinite)
    if (!finite.length) {
      min = 0
      max = 1
    } else {
      min = Math.min(...finite)
      max = Math.max(...finite)
      if (min === max) {
        const margin = Math.max(Math.abs(min) * 0.1, 1)
        min -= margin
        max += margin
      }
      if (axis.ticks) {
        min = Math.min(min, axis.ticks[0])
        max = Math.max(max, axis.ticks[axis.ticks.length - 1])
      } else {
        const nice = nlpNice(min, max, 5)
        if (nice) { min = nice.min; max = nice.max; ticks = nice.ticks }
      }
    }
  }
  if (!(max > min)) { max = min + 1 }
  if (!ticks) {
    ticks = axis.ticks
      ? axis.ticks.filter(value => value >= min - 1e-9 && value <= max + 1e-9)
      : Array.from({ length: 5 }, (_, index) => Number((min + (max - min) * index / 4).toPrecision(12)))
  }
  return { min, max, ticks, scale: value => (value - min) / (max - min) }
}

function nlpFormatter() {
  const normal = new Intl.NumberFormat(getLanguage(), { maximumSignificantDigits: 5, useGrouping: false })
  const scientific = new Intl.NumberFormat(getLanguage(), { notation: 'scientific', maximumSignificantDigits: 4 })
  return value => {
    const safe = Object.is(value, -0) ? 0 : value
    return Math.abs(safe) >= 1e5 || safe !== 0 && Math.abs(safe) < 1e-3 ? scientific.format(safe) : normal.format(safe)
  }
}

function nlpAxisLabel(axis) {
  return axis.unit ? axis.label + ' (' + axis.unit + ')' : axis.label
}

function createElement(doc, tag, className, text) {
  const element = doc.createElement(tag)
  element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

function nlpSmoothTrace(ctx, points) {
  if (points.length < 2) return
  ctx.moveTo(points[0][0], points[0][1])
  ctx.lineTo(points[0][0], points[0][1])
  if (points.length === 2) { ctx.lineTo(points[1][0], points[1][1]); return }
  const unique = []
  for (const point of points) if (!unique.length || point[0] > unique[unique.length - 1][0] + 1e-12) unique.push(point)
  if (unique.length < 2) return
  if (unique.length === 2) { ctx.lineTo(unique[1][0], unique[1][1]); return }
  const n = unique.length
  const h = [], d = []
  for (let index = 0; index < n - 1; index++) {
    h.push(unique[index + 1][0] - unique[index][0])
    d.push((unique[index + 1][1] - unique[index][1]) / h[index])
  }
  const tangent = new Array(n)
  tangent[0] = d[0]
  tangent[n - 1] = d[n - 2]
  for (let index = 1; index < n - 1; index++) {
    if (d[index - 1] * d[index] <= 0) tangent[index] = 0
    else {
      const w1 = 2 * h[index] + h[index - 1]
      const w2 = h[index] + 2 * h[index - 1]
      tangent[index] = (w1 + w2) / (w1 / d[index - 1] + w2 / d[index])
    }
  }
  for (let index = 0; index < n - 1; index++) {
    const a = unique[index], b = unique[index + 1], dx = b[0] - a[0]
    ctx.bezierCurveTo(a[0] + dx / 3, a[1] + tangent[index] * dx / 3,
      b[0] - dx / 3, b[1] - tangent[index + 1] * dx / 3, b[0], b[1])
  }
}

function nlpArrow(ctx, x1, y1, x2, y2, color, width = 1.6, opacity = 1, head = 7) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const length = Math.hypot(x2 - x1, y2 - y1)
  if (length < 1) return
  const size = Math.min(head, Math.max(4, length * 0.5))
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.strokeStyle = ctx.fillStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2 - Math.cos(angle) * size * 0.6, y2 - Math.sin(angle) * size * 0.6)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - size * Math.cos(angle - 0.47), y2 - size * Math.sin(angle - 0.47))
  ctx.lineTo(x2 - size * Math.cos(angle + 0.47), y2 - size * Math.sin(angle + 0.47))
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

function nlpMarker(ctx, x, y, marker, size, color, fill = true) {
  ctx.save()
  ctx.fillStyle = ctx.strokeStyle = color
  ctx.lineWidth = 1.6
  ctx.beginPath()
  if (marker === 'diamond') {
    const r = size * 1.18
    ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath()
    fill ? ctx.fill() : ctx.stroke()
  } else if (marker === 'square') {
    const r = size * 0.95
    ctx.rect(x - r, y - r, r * 2, r * 2)
    fill ? ctx.fill() : ctx.stroke()
  } else if (marker === 'triangle') {
    const r = size * 1.12
    ctx.moveTo(x, y - r); ctx.lineTo(x + r * 0.95, y + r * 0.8); ctx.lineTo(x - r * 0.95, y + r * 0.8); ctx.closePath()
    fill ? ctx.fill() : ctx.stroke()
  } else if (marker === 'circle') {
    ctx.arc(x, y, size, 0, Math.PI * 2)
    fill ? ctx.fill() : ctx.stroke()
  } else {
    ctx.arc(x, y, size * 0.82, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function nlpPanelSeries(panel) {
  return panel.series
}

function nlpDrawPlotPanel(ctx, width, height, figure, panel, state, theme, options) {
  const { xScale, yScale, format, toneFor } = state
  const colors = theme.colors
  const xAxis = figure.x, yAxis = figure.y
  const yShow = yAxis.show !== false
  const xShow = xAxis.show !== false
  const last = options.last
  const multi = options.multi
  const tickPx = Math.max(11.2, Math.min(12.6, width * 0.0155))
  const annotatePx = Math.max(11.2, Math.min(12.8, width * 0.016))
  const tickFont = tickPx + 'px ' + theme.fontFamily
  ctx.font = tickFont
  const yTickTexts = yShow ? yScale.ticks.map(value => format(value)) : []
  const left = yShow && yTickTexts.length ? Math.ceil(Math.max(...yTickTexts.map(text => ctx.measureText(text).width))) + 14 : 13
  const right = width - 15
  const top = 8
  const bottom = height - ((last && xShow) ? tickPx + 12 : 8)
  const plotWidth = Math.max(20, right - left)
  const plotHeight = Math.max(20, bottom - top)
  const xAt = value => left + xScale.scale(value) * plotWidth
  const yAt = value => bottom - yScale.scale(value) * plotHeight
  const plotRect = { left, top, right, bottom, plotWidth, plotHeight }
  const seriesList = nlpPanelSeries(panel)

  // Axis ticks and guides.
  ctx.save()
  ctx.lineWidth = 1
  ctx.textBaseline = 'middle'
  ctx.font = tickFont
  if (yShow) {
    ctx.textAlign = 'right'
    const gridOn = yAxis.grid === true || (yAxis.grid === undefined && !multi)
    for (let index = 0; index < yScale.ticks.length; index++) {
      const value = yScale.ticks[index]
      const y = yAt(value)
      if (y < top - 0.5 || y > bottom + 0.5) continue
      if (gridOn) {
        ctx.globalAlpha = 0.09; ctx.strokeStyle = theme.ink
        ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(right, y); ctx.stroke()
      }
      ctx.globalAlpha = 0.88; ctx.fillStyle = theme.muted
      ctx.fillText(yTickTexts[index], left - 7, y)
    }
    ctx.globalAlpha = 0.34; ctx.strokeStyle = theme.line
    ctx.beginPath(); ctx.moveTo(left, top); ctx.lineTo(left, bottom); ctx.stroke()
  }
  if (xShow) {
    const gridOn = xAxis.grid === true
    for (const value of xScale.ticks) {
      const x = xAt(value)
      if (x < left - 0.5 || x > right + 0.5) continue
      if (gridOn) {
        ctx.globalAlpha = 0.08; ctx.strokeStyle = theme.ink
        ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke()
      }
      if (last) {
        ctx.globalAlpha = 0.45; ctx.strokeStyle = theme.line
        ctx.beginPath(); ctx.moveTo(x, bottom); ctx.lineTo(x, bottom + 3.5); ctx.stroke()
      }
    }
  }
  ctx.globalAlpha = 0.35
  ctx.strokeStyle = theme.line
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(left, bottom); ctx.lineTo(right, bottom); ctx.stroke()
  ctx.restore()

  ctx.save()
  ctx.beginPath(); ctx.rect(left, top, plotWidth, plotHeight); ctx.clip()
  const marks = panel.marks ?? []
  const bandMarks = marks.filter(mark => mark.kind === 'band')
  const lineMarks = marks.filter(mark => mark.kind === 'vline' || mark.kind === 'hline')
  const arrowMarks = marks.filter(mark => mark.kind === 'arrow')

  for (const mark of bandMarks) {
    const color = colors[mark.tone ?? 'slate'] ?? colors.slate
    ctx.save()
    ctx.globalAlpha = mark.opacity ?? 0.08
    ctx.fillStyle = color
    if (mark.axis === 'x') ctx.fillRect(xAt(mark.from), top, Math.max(1, xAt(mark.to) - xAt(mark.from)), plotHeight)
    else ctx.fillRect(left, yAt(mark.to), plotWidth, Math.max(1, yAt(mark.from) - yAt(mark.to)))
    ctx.restore()
  }

  // Filled layers first so outlines stay legible above their own shading.
  for (let index = 0; index < seriesList.length; index++) {
    const series = seriesList[index]
    if (!series.fill) continue
    const color = colors[toneFor(series, index)] ?? colors.blue
    const points = series.points.map(point => [xAt(point[0]), yAt(point[1])])
    const baselineValue = Math.max(yScale.min, Math.min(yScale.max, 0))
    const baseY = yAt(baselineValue)
    const dim = state.highlight !== null && state.highlight !== series.label
    ctx.save()
    ctx.globalAlpha = dim ? Math.min(0.1, series.fill * 0.4) : series.fill
    ctx.fillStyle = color
    ctx.beginPath()
    if (series.smooth) {
      ctx.moveTo(points[0][0], points[0][1])
      nlpSmoothTrace(ctx, points)
    } else {
      points.forEach((point, pointIndex) => pointIndex ? ctx.lineTo(point[0], point[1]) : ctx.moveTo(point[0], point[1]))
    }
    ctx.lineTo(points[points.length - 1][0], baseY)
    ctx.lineTo(points[0][0], baseY)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }

  for (const mark of lineMarks) {
    const color = colors[mark.tone ?? 'slate'] ?? colors.slate
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 1.25
    ctx.globalAlpha = mark.opacity ?? 0.5
    ctx.beginPath()
    if (mark.kind === 'vline') { const x = xAt(mark.value); ctx.moveTo(x, top); ctx.lineTo(x, bottom) }
    else { const y = yAt(mark.value); ctx.moveTo(left, y); ctx.lineTo(right, y) }
    ctx.stroke()
    ctx.restore()
  }

  // Curves, then error bars. Scatter series only draw markers below.
  for (let index = 0; index < seriesList.length; index++) {
    const series = seriesList[index]
    if (figure.mode === 'scatter' || (series.stroke ?? 'solid') === 'none' || series.points.length < 2) continue
    const color = colors[toneFor(series, index)] ?? colors.blue
    const points = series.points.map(point => [xAt(point[0]), yAt(point[1])])
    const dim = state.highlight !== null && state.highlight !== series.label
    ctx.save()
    ctx.globalAlpha = dim ? 0.22 : 1
    ctx.strokeStyle = color
    ctx.lineWidth = series.width ?? 2.1
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    const stroke = series.stroke ?? 'solid'
    ctx.setLineDash(stroke === 'dashed' ? [7, 4] : stroke === 'dotted' ? [1.5, 4] : [])
    ctx.beginPath()
    if (series.smooth) nlpSmoothTrace(ctx, points)
    else { points.forEach((point, pointIndex) => pointIndex ? ctx.lineTo(point[0], point[1]) : ctx.moveTo(point[0], point[1])) }
    ctx.stroke()
    ctx.restore()
  }

  for (const mark of arrowMarks) {
    const color = colors[mark.tone ?? 'orange'] ?? colors.orange
    const x1 = xAt(mark.from[0]), y1 = yAt(mark.from[1]), x2 = xAt(mark.to[0]), y2 = yAt(mark.to[1])
    nlpArrow(ctx, x1, y1, x2, y2, color, 1.7, mark.opacity ?? 0.95, 7)
    if (mark.label) {
      drawFigureLabel(ctx, mark.label, (x1 + x2) / 2, (y1 + y2) / 2 - tickPx, 'center', color, theme.bg,
        '600 ' + annotatePx + 'px ' + theme.fontFamily, { maxX: right - 4, minX: left + 4, minY: top + 2, maxY: bottom - 2, opacity: 0.94 })
    }
  }

  // Markers and uncertainty intervals.
  for (let index = 0; index < seriesList.length; index++) {
    const series = seriesList[index]
    const color = colors[toneFor(series, index)] ?? colors.blue
    const dim = state.highlight !== null && state.highlight !== series.label
    const explicitMarker = series.marker
    const defaultMarker = figure.mode === 'scatter' || series.points.length === 1 ? 'dot' : 'none'
    const marker = explicitMarker === 'none' ? 'none' : explicitMarker ?? defaultMarker
    ctx.save()
    ctx.globalAlpha = dim ? 0.25 : 1
    const baseSize = series.markerSize ?? 4.4
    for (const point of series.points) {
      const px = xAt(point[0]), py = yAt(point[1])
      if (point.length === 4) {
        const low = yAt(point[2]), high = yAt(point[3])
        ctx.strokeStyle = color; ctx.lineWidth = 1.4
        ctx.beginPath(); ctx.moveTo(px, high); ctx.lineTo(px, low); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(px - 4, high); ctx.lineTo(px + 4, high); ctx.moveTo(px - 4, low); ctx.lineTo(px + 4, low); ctx.stroke()
        if (marker === 'none') nlpMarker(ctx, px, py, 'dot', 2.6, color, true)
      }
      if (marker !== 'none') nlpMarker(ctx, px, py, marker, baseSize, color, true)
    }
    ctx.restore()
  }

  // Active reading guide (used only when a legend item or the slider is engaged).
  if (state.highlight !== null) {
    for (let index = 0; index < seriesList.length; index++) {
      const series = seriesList[index]
      const point = state.probe.get(series)
      if (!point) continue
      const px = xAt(point[0]), py = yAt(point[1])
      const color = colors[toneFor(series, index)] ?? colors.blue
      ctx.save()
      ctx.globalAlpha = 0.45; ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash([3, 3])
      ctx.beginPath(); ctx.moveTo(px, top); ctx.lineTo(px, bottom); ctx.stroke(); ctx.restore()
      ctx.save()
      ctx.fillStyle = theme.bg; ctx.strokeStyle = color; ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(px, py, 5.4, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
      ctx.fillStyle = color; ctx.beginPath(); ctx.arc(px, py, 2.4, 0, Math.PI * 2); ctx.fill()
      ctx.restore()
    }
  }

  // Direct annotations sit above data, inside the plotting area.
  for (const note of panel.annotations ?? []) {
    const color = colors[note.tone ?? 'ink'] ?? theme.ink
    const px = xAt(note.at[0]), py = yAt(note.at[1])
    const font = '600 ' + annotatePx + 'px ' + theme.fontFamily
    ctx.save(); ctx.font = font
    const textWidth = ctx.measureText(note.text).width
    const align = note.align ?? 'start'
    let anchorX = align === 'center' ? px - textWidth / 2 : align === 'end' ? px - textWidth : px
    anchorX = Math.max(left + 5, Math.min(width - 14 - textWidth, anchorX))
    const boxMidX = anchorX + textWidth / 2
    if (note.to) nlpArrow(ctx, boxMidX, py, xAt(note.to[0]), yAt(note.to[1]), color, 1.25, 0.85, 6)
    ctx.restore()
    drawFigureLabel(ctx, note.text, anchorX, py, 'start', color, theme.bg, font,
      { maxX: right - 2, minX: left + 2, minY: top + 1, maxY: bottom - 1, opacity: 0.95, height: annotatePx + 1 })
  }

  ctx.restore()

  // Tick labels for the last panel, after the clip so edge labels are not cut.
  if (xShow && last) {
    ctx.save(); ctx.font = tickFont; ctx.fillStyle = theme.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.globalAlpha = 0.9
    for (const value of xScale.ticks) {
      const x = xAt(value)
      if (x < left - 0.5 || x > right + 0.5) continue
      const label = format(value)
      const half = Math.min(42, ctx.measureText(label).width / 2)
      const textX = Math.max(half, Math.min(width - 5 - half, x))
      ctx.fillText(label, textX, bottom + tickPx / 2 + 6, half * 2)
    }
    ctx.restore()
  }

  // Labels on reference lines, kept on the surface above the clipping region.
  for (const mark of lineMarks) {
    if (!mark.label) continue
    const color = colors[mark.tone ?? 'slate'] ?? colors.slate
    const px = mark.kind === 'vline' ? xAt(mark.value) : (left + right) / 2
    const py = mark.kind === 'vline' ? top + annotatePx / 2 + 2 : yAt(mark.value) - annotatePx
    drawFigureLabel(ctx, mark.label, px, py, 'center', color, theme.bg, '600 ' + annotatePx + 'px ' + theme.fontFamily,
      { minX: left + 2, maxX: right - 2, minY: top, maxY: bottom, opacity: 0.94, height: annotatePx })
  }
}

function nlpLegendKind(series, figure) {
  if (series.fill) return 'area'
  const marker = series.marker ?? ((figure.mode === 'scatter' || series.points.length === 1) ? 'dot' : 'none')
  if (figure.mode === 'scatter' || series.points.length === 1 || (marker !== 'none' && series.stroke === 'none')) return marker === 'circle' ? 'dot' : marker
  if (series.stroke === 'none') return 'dot'
  return 'line'
}

function nlpSwatch(doc, series, figure, tone, color) {
  const kind = nlpLegendKind(series, figure)
  const swatch = doc.createElement('span')
  swatch.className = 'nl-plot-key nl-plot-key--' + kind
  swatch.style.setProperty('--nl-key', color)
  swatch.dataset.tone = tone
  swatch.setAttribute('aria-hidden', 'true')
  if (kind === 'line') {
    const stroke = series.stroke ?? 'solid'
    if (stroke === 'dashed') swatch.classList.add('is-dashed')
    if (stroke === 'dotted') swatch.classList.add('is-dotted')
  }
  return swatch
}

export function mountPlot(root, figure) {
  const doc = root.ownerDocument
  const multi = Array.isArray(figure.panels) && figure.panels.length > 0
  const panels = multi ? figure.panels : [{
    title: '', series: figure.series,
    ...(figure.marks ? { marks: figure.marks } : {}),
    ...(figure.annotations ? { annotations: figure.annotations } : {}),
  }]
  const allSeries = panels.flatMap(panel => panel.series)

  const legendByLabel = new Map()
  const legendItems = []
  for (const series of allSeries) {
    if (series.legend === false || legendByLabel.has(series.label)) continue
    const tone = series.tone ?? nlpDefaultTones[legendItems.length % nlpDefaultTones.length]
    const item = { label: series.label, tone, series }
    legendItems.push(item)
    legendByLabel.set(series.label, item)
  }
  const toneFor = (series, index) => series.tone ?? legendByLabel.get(series.label)?.tone ?? nlpDefaultTones[index % nlpDefaultTones.length]

  const xValues = [], yValues = []
  for (const series of allSeries) for (const point of series.points) {
    xValues.push(point[0]); yValues.push(point[1])
    if (point.length === 4) yValues.push(point[2], point[3])
  }
  for (const panel of panels) for (const mark of panel.marks ?? []) {
    if (mark.kind === 'vline') xValues.push(mark.value)
    else if (mark.kind === 'hline') yValues.push(mark.value)
    else if (mark.kind === 'band') (mark.axis === 'x' ? xValues : yValues).push(mark.from, mark.to)
    else if (mark.kind === 'arrow') { xValues.push(mark.from[0], mark.to[0]); yValues.push(mark.from[1], mark.to[1]) }
  }
  for (const note of panels.flatMap(panel => panel.annotations ?? [])) {
    xValues.push(note.at[0]); yValues.push(note.at[1])
    if (note.to) { xValues.push(note.to[0]); yValues.push(note.to[1]) }
  }
  const xScale = nlpScale(xValues, figure.x)
  const yScale = nlpScale(yValues, figure.y)
  const format = nlpFormatter()

  const state = {
    selectedLabel: legendItems[0]?.label ?? allSeries[0]?.label,
    highlight: multi ? null : (legendItems[0]?.label ?? allSeries[0]?.label),
    pointIndex: 0,
    probe: new Map(),
    xScale, yScale, format, toneFor,
  }
  const legend = doc.createElement('div')
  legend.className = 'nl-plot-legend';
  legend.setAttribute('role', 'group')
  legend.setAttribute('aria-label', t('选择数据系列'))
  const buttons = new Map()
  if (legendItems.length) {
    for (const item of legendItems) {
      const button = doc.createElement('button')
      button.type = 'button'
      button.className = 'nl-paper-button nl-figure-control nl-plot-series'
      button.append(nlpSwatch(doc, item.series, figure, item.tone, 'var(--nl-viz-' + item.tone + ')'), doc.createTextNode(item.label))
      button.addEventListener('click', () => selectLabel(item.label))
      legend.append(button)
      buttons.set(item.label, button)
    }
  }

  const frames = doc.createElement('div')
  frames.className = 'nl-plot-frames'
  const redraws = []
  panels.forEach((panel, panelIndex) => {
    const section = doc.createElement('section')
    section.className = 'nl-plot-panel'
    const hasHead = Boolean(panel.badge || panel.title || (panel.stats && panel.stats.length))
    if (hasHead) {
      const head = doc.createElement('header')
      head.className = 'nl-plot-panel-head'
      if (panel.badge) {
        const badge = doc.createElement('span'); badge.className = 'nl-plot-badge'; badge.textContent = panel.badge; head.append(badge)
      }
      if (panel.title) {
        const title = doc.createElement('h4'); title.className = 'nl-plot-panel-title'; title.textContent = panel.title; head.append(title)
      }
      if (panel.stats && panel.stats.length) {
        const stats = doc.createElement('div'); stats.className = 'nl-plot-stats'
        for (const stat of panel.stats) {
          const chip = doc.createElement('span'); chip.className = 'nl-plot-stat'; chip.dataset.tone = stat.tone ?? 'plain'
          if (stat.symbol) {
            const symbol = doc.createElement('span'); symbol.className = 'nl-plot-stat-symbol'; symbol.textContent = stat.symbol + ' = '; chip.append(symbol)
          }
          const value = doc.createElement('span'); value.className = 'nl-plot-stat-value'; value.textContent = stat.value; chip.append(value)
          stats.append(chip)
        }
        head.append(stats)
      }
      section.append(head)
    }
    const surface = doc.createElement('div')
    surface.className = 'nl-plot-surface ' + (multi ? 'nl-plot-surface--panel' : 'nl-plot-surface--solo')
    surface.setAttribute('role', 'img')
    surface.setAttribute('aria-label', [panel.badge, panel.title].filter(Boolean).join(' ') + (panel.title ? '：' : '') + panel.series.map(entry => entry.label).join('、'))
    const redraw = createFigureCanvas(surface, (ctx, width, height) => {
      // This callback first receives a non-empty width after the preview has
      // been attached, so ancestor theme tokens are available here. Re-read it
      // on every redraw so an in-place light/dark switch updates the palette.
      const theme = readFigureTheme(root)
      applyFigureTheme(root, theme)
      nlpDrawPlotPanel(ctx, width, height, figure, panel, state, theme, {
        last: panelIndex === panels.length - 1, multi, panelIndex,
      })
    })
    section.append(surface)
    frames.append(section)
    redraws.push(redraw)
  })

  const yTitle = figure.y.show === false ? null : createElement(doc, 'p', 'nl-plot-axis nl-plot-axis-y', nlpAxisLabel(figure.y))
  if (yTitle) root.append(legend, yTitle, frames)
  else root.append(legend, frames)
  const xTitle = figure.x.show === false ? null : createElement(doc, 'p', 'nl-plot-axis nl-plot-axis-x', nlpAxisLabel(figure.x))
  if (xTitle) root.append(xTitle)

  const explore = doc.createElement('details')
  explore.className = 'nl-plot-explore'
  if (!multi) explore.open = true
  const summary = doc.createElement('summary'); summary.textContent = getLanguage() === 'en' ? 'Explore data' : '探索数据'
  const probe = doc.createElement('label'); probe.className = 'nl-plot-probe'
  const indexLabel = doc.createElement('span'); indexLabel.textContent = t('读数位置')
  const slider = doc.createElement('input'); slider.type = 'range'; slider.min = '0'; slider.step = '1'; slider.value = '0'
  probe.append(indexLabel, slider)
  const readout = doc.createElement('output'); readout.className = 'nl-figure-detail nl-plot-readout'; readout.setAttribute('aria-live', 'polite')
  explore.append(summary, probe, readout)
  root.append(explore)

  // Share an x coordinate across panels, never an array offset. Duplicate
  // scatter samples at the same x get separate positions in occurrence order.
  function samplesFor(label) {
    const matches = panels.flatMap(panel => panel.series
      .filter(series => series.label === label)
      .map(series => ({ panel, series })))
    if (matches.length === 1) {
      const { series } = matches[0]
      return series.points.map(point => ({ x: point[0], points: new Map([[series, point]]) }))
    }
    const byX = new Map()
    for (const { series } of matches) {
      const counts = new Map()
      for (const point of series.points) {
        const x = point[0]
        const index = counts.get(x) ?? 0
        counts.set(x, index + 1)
        if (!byX.has(x)) byX.set(x, [])
        const rows = byX.get(x)
        if (!rows[index]) rows.push({ x, points: new Map(), matches })
        rows[index].points.set(series, point)
      }
    }
    return [...byX.keys()].sort((a, b) => a - b).flatMap(x => byX.get(x))
  }
  let samples = samplesFor(state.selectedLabel)
  function updateReadout() {
    const { x, points, matches } = samples[state.pointIndex]
    state.probe = points
    const unitValue = (value, axis) => format(value) + (axis.unit === '%' ? '%' : axis.unit ? ' ' + axis.unit : '')
    function reading(point) {
      if (!point) return t('未采样')
      const [, y, low, high] = point
      const interval = low === undefined ? '' : ' · ' + t('范围 {0}–{1}', unitValue(low, figure.y), unitValue(high, figure.y))
      return figure.y.label + ' ' + unitValue(y, figure.y) + interval
    }
    const heading = state.selectedLabel + ' · ' + figure.x.label + ' ' + unitValue(x, figure.x)
    readout.textContent = matches
      ? [heading, ...matches.map(({ panel, series }) =>
        [panel.badge, panel.title].filter(Boolean).join(' ') + ' · ' + reading(points.get(series)))].join('\n')
      : heading + ' · ' + reading(points.values().next().value)
    slider.setAttribute('aria-valuetext', readout.textContent)
  }
  function sync() {
    const max = samples.length - 1
    state.pointIndex = Math.max(0, Math.min(state.pointIndex, max))
    slider.max = String(max); slider.value = String(state.pointIndex); slider.disabled = max === 0
    for (const [label, button] of buttons) button.setAttribute('aria-pressed', String(state.highlight === label))
    updateReadout()
    for (const redraw of redraws) redraw()
  }
  function selectLabel(label) {
    if (state.highlight === label) state.highlight = null
    else { state.selectedLabel = label; state.highlight = label }
    samples = samplesFor(label)
    if (state.pointIndex >= samples.length) state.pointIndex = 0
    sync()
  }
  slider.addEventListener('input', () => {
    state.pointIndex = Number(slider.value)
    state.highlight = state.selectedLabel
    sync()
  })
  sync()
}
