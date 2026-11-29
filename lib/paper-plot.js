import { createFigureCanvas } from './figure-canvas.js'
import { getLanguage, t } from './i18n.js'

const seriesColors = ['#257478', '#516bb5', '#ab5d31', '#775292', '#8a6a26', '#446779']
const seriesDashes = [[], [7, 3], [2, 3], [10, 3, 2, 3], [5, 4], [3, 3, 7, 3]]

function roundedDomain(min, max, count) {
  const rough = (max - min) / (count - 1)
  if (!Number.isFinite(rough) || rough <= 0) return null
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 2.5, 5, 10].find(value => value * magnitude >= rough) * magnitude
  const first = Math.floor(min / step), last = Math.ceil(max / step)
  const start = first * step
  const span = (last - first) * step
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first >= last ||
      last - first > count + 1 || !Number.isFinite(start + span) || !Number.isFinite(span)) return null
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => ({
    relative: i / (last - first), value: (first + i) * step,
  }))
  return { ticks, scale: value => (value - start) / span }
}

function domain(values, count) {
  const min = Math.min(...values), max = Math.max(...values)
  const rounded = roundedDomain(min, max, count)
  if (rounded) return rounded
  const magnitude = Math.max(Math.abs(min), Math.abs(max)) || 1
  let low = min / magnitude, high = max / magnitude
  if (low === high) {
    low -= .1
    high += .1
  }
  const span = high - low
  const ticks = Array.from({ length: count }, (_, index) => {
    const relative = index / (count - 1)
    const value = (low + span * relative) * magnitude
    return { relative, value: Number.isFinite(value) ? value : Math.sign(value) * Number.MAX_VALUE }
  })
  return { ticks, scale: value => (value / magnitude - low) / span }
}

function axisLabel({ label, unit }) {
  return unit ? label + ' (' + unit + ')' : label
}

function inkLine(ctx, x0, y0, x1, y1) {
  ctx.beginPath()
  ctx.moveTo(x0, y0)
  ctx.lineTo(x1, y1)
  ctx.stroke()
}

function drawPlot(ctx, width, height, figure, selected, pointIndex, format) {
  const points = figure.series.flatMap(series => series.points)
  const x = domain(points.map(point => point[0]), width < 360 ? 3 : 5)
  const y = domain(points.flatMap(point => point.slice(1)), 5)
  ctx.font = '15px system-ui, sans-serif'
  const left = Math.min(width * .38, Math.max(...y.ticks.map(tick => ctx.measureText(format(tick.value)).width)) + 12)
  const right = width - 19, top = 12, bottom = height - 26
  const xAt = value => left + x.scale(value) * (right - left)
  const yAt = value => bottom - y.scale(value) * (bottom - top)

  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  ctx.lineWidth = 1
  for (const tick of y.ticks) {
    const position = bottom - tick.relative * (bottom - top)
    ctx.strokeStyle = '#e2e7ea'
    inkLine(ctx, left, position, right, position)
    ctx.fillStyle = '#59646d'
    ctx.fillText(format(tick.value), left - 6, position, left - 7)
  }
  ctx.strokeStyle = '#8a969d'
  inkLine(ctx, left, top, left, bottom)
  inkLine(ctx, left, bottom, right, bottom)
  ctx.textAlign = 'center'
  ctx.fillStyle = '#59646d'
  for (const tick of x.ticks) {
    const position = left + tick.relative * (right - left)
    inkLine(ctx, position, bottom, position, bottom + 4)
    const label = format(tick.value)
    const half = Math.min(42, ctx.measureText(label).width / 2)
    const textX = Math.max(half, Math.min(width - half, position))
    ctx.fillText(label, textX, bottom + 15, half * 2)
  }

  const [pointX, pointY] = figure.series[selected].points[pointIndex]
  const cursorX = xAt(pointX), cursorY = yAt(pointY)
  ctx.strokeStyle = '#a9b9bb'
  ctx.setLineDash([3, 3])
  inkLine(ctx, cursorX, top, cursorX, bottom)
  ctx.setLineDash([])

  const order = figure.series.map((_, index) => index).filter(index => index !== selected)
  order.push(selected)
  for (const index of order) {
    const series = figure.series[index]
    ctx.strokeStyle = ctx.fillStyle = seriesColors[index]
    ctx.globalAlpha = index === selected ? 1 : .64
    ctx.lineWidth = index === selected ? 2.2 : 1.8
    if (figure.mode === 'line' && series.points.length > 1) {
      ctx.setLineDash(seriesDashes[index])
      ctx.beginPath()
      series.points.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(xAt(x), yAt(y))
        else ctx.lineTo(xAt(x), yAt(y))
      })
      ctx.stroke()
      ctx.setLineDash([])
    }
    for (const [x, y, low, high] of series.points) {
      const px = xAt(x)
      if (low !== undefined) {
        const lo = yAt(low), hi = yAt(high)
        inkLine(ctx, px, lo, px, hi)
        inkLine(ctx, px - 4, lo, px + 4, lo)
        inkLine(ctx, px - 4, hi, px + 4, hi)
      }
      if (figure.mode === 'scatter' || series.points.length === 1 || low !== undefined) {
        ctx.beginPath()
        ctx.arc(px, yAt(y), 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }
  ctx.globalAlpha = 1
  ctx.fillStyle = seriesColors[selected]
  ctx.strokeStyle = '#fff'
  ctx.beginPath()
  ctx.arc(cursorX, cursorY, 4.8, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
}

export function mountPlot(root, figure) {
  const doc = root.ownerDocument
  const normal = new Intl.NumberFormat(getLanguage(), { maximumSignificantDigits: 5, useGrouping: false })
  const scientific = new Intl.NumberFormat(getLanguage(), { notation: 'scientific', maximumSignificantDigits: 4 })
  const format = value => Math.abs(value) >= 1e5 || (value !== 0 && Math.abs(value) < .001)
    ? scientific.format(value) : normal.format(value)
  const axes = [figure.x, figure.y].map((axis, index) => {
    const label = doc.createElement('p')
    label.className = index === 0 ? 'nl-plot-axis nl-plot-axis-x' : 'nl-plot-axis'
    label.textContent = axisLabel(axis)
    return label
  })

  const legend = doc.createElement('div')
  legend.className = 'nl-figure-controls nl-plot-legend'
  legend.setAttribute('role', 'group')
  legend.setAttribute('aria-label', t('选择数据系列'))
  const surface = doc.createElement('div')
  surface.className = 'nl-plot-surface'
  const probe = doc.createElement('label')
  probe.className = 'nl-plot-probe'
  const indexLabel = doc.createElement('span')
  indexLabel.textContent = t('读数位置')
  const slider = doc.createElement('input')
  slider.type = 'range'
  slider.min = '0'
  slider.step = '1'
  probe.append(indexLabel, slider)
  const readout = doc.createElement('output')
  readout.className = 'nl-figure-detail nl-plot-readout'
  readout.setAttribute('aria-live', 'polite')
  let selected = 0, pointIndex = 0
  const redraw = createFigureCanvas(surface,
    (ctx, width, height) => drawPlot(ctx, width, height, figure, selected, pointIndex, format))
  const buttons = figure.series.map((series, index) => {
    const button = doc.createElement('button')
    button.type = 'button'
    button.className = 'nl-paper-button nl-figure-control nl-plot-series'
    const swatch = doc.createElement('span')
    swatch.className = 'nl-plot-key'
    swatch.style.backgroundColor = seriesColors[index]
    swatch.setAttribute('aria-hidden', 'true')
    button.append(swatch, doc.createTextNode(series.label))
    button.addEventListener('click', () => selectSeries(index))
    legend.append(button)
    return button
  })

  const unitValue = (value, axis) => format(value) + (axis.unit === '%' ? '%' : axis.unit ? ' ' + axis.unit : '')
  function update() {
    const { label, points } = figure.series[selected]
    const [x, y, low, high] = points[pointIndex]
    const interval = low === undefined ? '' : ' · ' + t('范围 {0}–{1}', unitValue(low, figure.y), unitValue(high, figure.y))
    readout.textContent = label + ' · ' + figure.x.label + ' ' + unitValue(x, figure.x) +
      ' · ' + figure.y.label + ' ' + unitValue(y, figure.y) + interval
    slider.setAttribute('value', String(pointIndex))
    slider.setAttribute('aria-valuetext', readout.textContent)
    redraw()
  }
  function selectSeries(index) {
    selected = index
    const last = figure.series[index].points.length - 1
    pointIndex = Math.min(pointIndex, last)
    slider.max = String(last)
    slider.value = String(pointIndex)
    slider.disabled = last === 0
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
    update()
  }
  slider.addEventListener('input', () => {
    pointIndex = Number(slider.value)
    update()
  })
  root.append(legend, axes[1], surface, axes[0], probe, readout)
  selectSeries(0)
}
