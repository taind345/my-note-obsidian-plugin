import { PAGE_WIDTH } from './lineSnap'

export interface PasteTargetEntry {
  id: string
  getElement: () => HTMLDivElement | null
  handlePaste: (e: ClipboardEvent, anchor: { x: number; y: number } | null) => boolean
}

interface VisibleCandidate {
  entry: PasteTargetEntry
  rect: DOMRect
  visLeft: number
  visTop: number
  visRight: number
  visBottom: number
  visArea: number
  vpCenterY: number
}

const registry = new Map<string, PasteTargetEntry>()
let lastPointer: { x: number; y: number } | null = null
let lastInteractedId: string | null = null
let listenersAttached = false

function isEditableElement(el: HTMLElement | null): boolean {
  if (!el) return false
  const tag = el.tagName
  return tag === 'TEXTAREA' || tag === 'INPUT' || el.isContentEditable
}

function onPointerTrack(e: PointerEvent): void {
  lastPointer = { x: e.clientX, y: e.clientY }
}

function getViewportRect(el: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const winLeft = 0
  const winTop = 0
  const winRight = window.innerWidth
  const winBottom = window.innerHeight
  const scroller = el.closest('.mybook-pages-scroll, .notebook-workspace')
  if (!scroller) {
    return { left: winLeft, top: winTop, right: winRight, bottom: winBottom }
  }
  const sr = scroller.getBoundingClientRect()
  return {
    left: Math.max(winLeft, sr.left),
    top: Math.max(winTop, sr.top),
    right: Math.min(winRight, sr.right),
    bottom: Math.min(winBottom, sr.bottom),
  }
}

function collectVisibleCandidates(): VisibleCandidate[] {
  const hasActiveLeaf = typeof document !== 'undefined' && !!document.querySelector('.workspace-leaf.mod-active')
  const candidates: VisibleCandidate[] = []

  for (const entry of registry.values()) {
    const el = entry.getElement()
    if (!el || !el.isConnected) continue

    const leaf = el.closest('.workspace-leaf')
    if (leaf && hasActiveLeaf && !leaf.classList.contains('mod-active')) {
      continue
    }

    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue

    const vp = getViewportRect(el)
    const visLeft = Math.max(rect.left, vp.left)
    const visTop = Math.max(rect.top, vp.top)
    const visRight = Math.min(rect.right, vp.right)
    const visBottom = Math.min(rect.bottom, vp.bottom)
    const visW = visRight - visLeft
    const visH = visBottom - visTop
    if (visW <= 0 || visH <= 0) continue

    candidates.push({
      entry,
      rect,
      visLeft,
      visTop,
      visRight,
      visBottom,
      visArea: visW * visH,
      vpCenterY: (vp.top + vp.bottom) / 2,
    })
  }

  return candidates
}

function pickWinningCandidate(candidates: VisibleCandidate[]): {
  winner: VisibleCandidate
  anchor: { x: number; y: number }
} {
  // Priority 1: pointer is directly over a visible page slice
  if (lastPointer) {
    const hovered = candidates.find(
      (c) =>
        lastPointer!.x >= c.visLeft &&
        lastPointer!.x <= c.visRight &&
        lastPointer!.y >= c.visTop &&
        lastPointer!.y <= c.visBottom
    )
    if (hovered) {
      const scale = hovered.rect.width / PAGE_WIDTH
      return {
        winner: hovered,
        anchor: {
          x: (lastPointer.x - hovered.rect.left) / scale,
          y: (lastPointer.y - hovered.rect.top) / scale,
        },
      }
    }
  }

  // Priority 2: largest visible area; tie-break within 5% by lastInteractedId then vertical proximity
  let maxArea = 0
  for (const c of candidates) {
    if (c.visArea > maxArea) maxArea = c.visArea
  }
  const topCandidates = candidates.filter((c) => c.visArea >= maxArea * 0.95)
  let winner = topCandidates[0]

  const interacted = topCandidates.find((c) => c.entry.id === lastInteractedId)
  if (interacted) {
    winner = interacted
  } else if (topCandidates.length > 1) {
    let bestDist = Infinity
    for (const c of topCandidates) {
      const dist = Math.abs((c.rect.top + c.rect.bottom) / 2 - c.vpCenterY)
      if (dist < bestDist) {
        bestDist = dist
        winner = c
      }
    }
  }

  const scale = winner.rect.width / PAGE_WIDTH
  return {
    winner,
    anchor: {
      x: ((winner.visLeft + winner.visRight) / 2 - winner.rect.left) / scale,
      y: ((winner.visTop + winner.visBottom) / 2 - winner.rect.top) / scale,
    },
  }
}

function onWindowPaste(e: ClipboardEvent): void {
  if (e.defaultPrevented) return
  if (
    isEditableElement(e.target as HTMLElement | null) ||
    isEditableElement(document.activeElement as HTMLElement | null)
  ) {
    return
  }

  const candidates = collectVisibleCandidates()
  if (candidates.length === 0) return

  const { winner, anchor } = pickWinningCandidate(candidates)
  winner.entry.handlePaste(e, anchor)
}

function attachListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return
  window.addEventListener('pointermove', onPointerTrack, { passive: true, capture: true })
  window.addEventListener('pointerdown', onPointerTrack, { passive: true, capture: true })
  window.addEventListener('paste', onWindowPaste)
  listenersAttached = true
}

function detachListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') return
  window.removeEventListener('pointermove', onPointerTrack, { capture: true })
  window.removeEventListener('pointerdown', onPointerTrack, { capture: true })
  window.removeEventListener('paste', onWindowPaste)
  listenersAttached = false
}

export function markPastePageInteracted(id: string): void {
  lastInteractedId = id
}

export function registerPastePage(entry: PasteTargetEntry): () => void {
  registry.set(entry.id, entry)
  attachListeners()
  return () => {
    registry.delete(entry.id)
    if (lastInteractedId === entry.id) {
      lastInteractedId = null
    }
    if (registry.size === 0) {
      detachListeners()
    }
  }
}
