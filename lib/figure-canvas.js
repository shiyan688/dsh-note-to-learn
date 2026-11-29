const painters = new WeakMap()
export const FIGURE_CANVAS = 'canvas.nl-figure-canvas'

export function createFigureCanvas(surface, draw) {
  const { ownerDocument: doc } = surface
  const canvas = doc.createElement('canvas')
  canvas.className = 'nl-figure-canvas'
  canvas.setAttribute('aria-hidden', 'true')
  surface.prepend(canvas)

  function redraw() {
    const width = surface.clientWidth, height = surface.clientHeight
    if (!width || !height) return
    const ratio = Math.min(2, doc.defaultView.devicePixelRatio || 1)
    const pixelWidth = Math.ceil(width * ratio), pixelHeight = Math.ceil(height * ratio)
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0)
    ctx.clearRect(0, 0, width, height)
    draw(ctx, width, height)
  }
  painters.set(canvas, redraw)
  return redraw
}

export function redrawFigureCanvases(root) {
  for (const canvas of root.querySelectorAll(FIGURE_CANVAS)) painters.get(canvas)?.()
}
