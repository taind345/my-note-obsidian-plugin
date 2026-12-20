import type { ToolType } from '@/shared/types/notebook'
import { resolveInkColor } from '@/shared/lib/tools-config'

/**
 * Build a hardware-composited SVG dot cursor matching OneNote's minimal nib dot.
 * Uses CSS cursor instead of a JS-tracked DOM node for 0-frame latency on
 * Windows drawing tablets (XP-Pen, Wacom, Surface Pen).
 */
export function buildDotCursorCss(
  tool: ToolType,
  color: string,
  strokeWidth: number,
  darkMode = false
): string | undefined {
  if (tool !== 'pen' && tool !== 'highlighter') return undefined

  const resolvedColor = resolveInkColor(color, darkMode)
  const size = 24
  const center = size / 2

  if (tool === 'highlighter') {
    const r = Math.max(4, Math.min(10, Number((strokeWidth * 0.72).toFixed(2))))
    const ring = darkMode ? 'rgba(15,23,42,0.65)' : 'rgba(255,255,255,0.75)'
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
      `<circle cx="${center}" cy="${center}" r="${r}" fill="${resolvedColor}" fill-opacity="0.48" stroke="${ring}" stroke-width="1"/>` +
      `<circle cx="${center}" cy="${center}" r="${r}" fill="none" stroke="${resolvedColor}" stroke-opacity="0.85" stroke-width="0.75"/>` +
      `</svg>`
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${center} ${center}, crosshair`
  }

  // Pen: crisp minimal dot only. Subtle contrasting halo is invisible on matching
  // background paper while keeping the dot legible over dark ink or dark mode.
  const r = Math.max(1.75, Math.min(7.5, Number((strokeWidth * 0.5 + 0.85).toFixed(2))))
  const halo = darkMode ? 'rgba(15,23,42,0.78)' : 'rgba(255,255,255,0.88)'
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${center}" cy="${center}" r="${(r + 0.65).toFixed(2)}" fill="none" stroke="${halo}" stroke-width="1"/>` +
    `<circle cx="${center}" cy="${center}" r="${r}" fill="${resolvedColor}"/>` +
    `</svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${center} ${center}, crosshair`
}
