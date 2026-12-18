export function roundRectPath(ctx, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + width - r, y)
  ctx.quadraticCurveTo(x + width, y, x + width, y + r)
  ctx.lineTo(x + width, y + height - r)
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
  ctx.lineTo(x + r, y + height)
  ctx.quadraticCurveTo(x, y + height, x, y + height - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

export function drawFigureLabel(ctx, text, x, y, align, foreground, background, font, options = {}) {
  const padX = options.padX ?? 5
  const padY = options.padY ?? 3
  const maxX = options.maxX ?? Infinity
  const minX = options.minX ?? -Infinity
  const minY = options.minY ?? -Infinity
  const maxY = options.maxY ?? Infinity
  ctx.save()
  ctx.font = font
  const width = ctx.measureText(text).width
  const height = (options.height ?? 15) + padY * 2
  let left = align === 'center' ? x - width / 2 : align === 'end' ? x - width : x
  left = Math.max(minX, Math.min(maxX - width, left))
  let top = y - height / 2
  top = Math.max(minY, Math.min(maxY - height, top))
  ctx.globalAlpha = options.opacity ?? 0.96
  ctx.fillStyle = background
  roundRectPath(ctx, left - padX, top, width + padX * 2, height, 5)
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.fillStyle = foreground
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, left, top + height / 2)
  ctx.restore()
  return { left, right: left + width, top, bottom: top + height, midX: left + width / 2, midY: top + height / 2 }
}
