const lightPalette = {
  blue: '#3f74da', teal: '#1e9a88', orange: '#df6a2c', violet: '#7c5bb8',
  gold: '#ad7a1c', red: '#cb4d4d', slate: '#67788c',
}
const darkPalette = {
  blue: '#83a9ff', teal: '#61d3be', orange: '#ff9b63', violet: '#b6a0f4',
  gold: '#e2b85c', red: '#f28989', slate: '#a6b5c7',
}

function colorParts(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  let match = /^#([0-9a-f]{3,8})$/i.exec(text)
  if (match) {
    let hex = match[1]
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map(part => part + part).join('')
    if (hex.length !== 6 && hex.length !== 8) return null
    return [0, 2, 4].map((offset, index) => parseInt(hex.slice(offset, offset + 2), 16))
      .concat(hex.length === 8 ? [parseInt(hex.slice(6, 8), 16) / 255] : [1])
  }
  match = /^rgba?\(([^)]+)\)$/i.exec(text)
  if (match) {
    const parts = match[1].split(/[ ,/]+/).filter(Boolean)
      .map(part => part.endsWith('%') ? Number(part.slice(0, -1)) / 100 * 255 : Number(part))
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      return [parts[0], parts[1], parts[2], Number.isFinite(parts[3]) ? parts[3] : 1]
    }
  }
  return null
}

function normalizeColor(color, doc) {
  try {
    const ctx = doc.createElement('canvas').getContext('2d')
    if (!ctx) return color
    ctx.fillStyle = '#010203'
    ctx.fillStyle = color
    return ctx.fillStyle || color
  } catch { return color }
}

function colorBrightness(color, doc) {
  const normalized = normalizeColor(color, doc)
  const parts = colorParts(normalized)
  if (!parts) return null
  const linear = parts.slice(0, 3).map(channel => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return parts[3] < 0.1 ? null : linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
}

// Sample computed CSS tokens only after the figure is attached to its document.
// Markdown previews mount their figures while the preview fragment is detached.
export function readFigureTheme(root) {
  const doc = root.ownerDocument
  const win = doc.defaultView
  const style = win.getComputedStyle(root)
  const docTheme = `${doc.documentElement?.dataset?.theme ?? ''} ${doc.body?.dataset?.theme ?? ''} ${doc.documentElement?.className ?? ''}`
  const background = style.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(style.backgroundColor)
    ? style.backgroundColor : (style.getPropertyValue('--nl-fig-bg').trim() || 'rgb(255, 255, 255)')
  let backgroundBrightness = colorBrightness(background, doc)
  if (backgroundBrightness === null) backgroundBrightness = colorBrightness(normalizeColor(style.getPropertyValue('--nl-fig-bg').trim(), doc), doc)
  const dark = /\bdark\b/i.test(docTheme) || (backgroundBrightness !== null && backgroundBrightness < 0.3)
  const probe = doc.createElement('span')
  probe.style.cssText = 'display:none;position:absolute;pointer-events:none;color:var(--nl-fig-muted);background:var(--nl-fig-panel);border-color:var(--nl-fig-line);'
  root.append(probe)
  const probeStyle = win.getComputedStyle(probe)
  const colors = { ...(dark ? darkPalette : lightPalette), ink: style.color || (dark ? '#edf1f8' : '#1b2a3d') }
  const theme = {
    dark,
    bg: background,
    ink: style.color || colors.ink,
    muted: probeStyle.color || (dark ? '#9ba9ba' : '#647386'),
    panel: probeStyle.backgroundColor || (dark ? '#1a2533' : '#f3f6f9'),
    line: probeStyle.borderTopColor || (dark ? '#2e3b4b' : '#dbe1e8'),
    fontFamily: style.fontFamily || 'system-ui, "Microsoft YaHei UI", sans-serif',
    colors,
  }
  probe.remove()
  return theme
}

export function applyFigureTheme(root, theme) {
  for (const name of ['blue', 'teal', 'orange', 'violet', 'gold', 'red', 'slate', 'ink']) {
    root.style.setProperty('--nl-viz-' + name, theme.colors[name] || theme.ink)
  }
}

// One subscription per live editor. Its current figures may be replaced on any
// page change, so the subscription must never close over individual canvases.
export function watchFigureTheme(root, refresh, signal) {
  const doc = root.ownerDocument
  const win = doc.defaultView
  const Observer = win?.MutationObserver
  if (!Observer || signal.aborted) return
  let frame = null
  const trigger = () => {
    if (frame !== null || signal.aborted) return
    frame = win.requestAnimationFrame(() => {
      frame = null
      if (root.isConnected && !signal.aborted) refresh()
    })
  }
  const observer = new Observer(trigger)
  const watched = [doc.documentElement, doc.body, doc.head]
  let ancestor = root
  while (ancestor && ancestor !== doc.documentElement && ancestor !== doc.body) {
    watched.push(ancestor)
    ancestor = ancestor.parentElement
  }
  for (const target of watched) {
    if (!target) continue
    observer.observe(target, {
      attributes: true,
      attributeFilter: ['class', 'data-theme', 'style', 'data-color-scheme', 'data-mode'],
      ...(target === doc.head ? { childList: true, subtree: true } : {}),
    })
  }
  const media = win.matchMedia?.('(prefers-color-scheme: dark)')
  media?.addEventListener?.('change', trigger)
  signal.addEventListener('abort', () => {
    observer.disconnect()
    media?.removeEventListener?.('change', trigger)
    if (frame !== null) win.cancelAnimationFrame(frame)
  }, { once: true })
}
