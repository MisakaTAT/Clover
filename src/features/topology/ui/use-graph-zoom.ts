import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/shared/lib/motion'

export const MIN_ZOOM = 25
export const MAX_ZOOM = 200

function clearTransform(svg: SVGSVGElement) {
  svg.style.transform = ''
  svg.style.transformOrigin = ''
  svg.style.willChange = ''
}

export function useGraphZoom(width: number, height: number, initialZoom: number) {
  const viewport = useRef<HTMLDivElement>(null)
  const graph = useRef<SVGSVGElement>(null)
  const [zoom, setZoom] = useState(initialZoom)
  const target = useRef(initialZoom)
  const visualScale = useRef(initialZoom / 100)
  const frame = useRef<number | null>(null)
  const pendingCommit = useRef<(() => void) | null>(null)

  function stopZoom() {
    if (frame.current === null) return
    cancelAnimationFrame(frame.current)
    frame.current = null
    const commit = pendingCommit.current
    pendingCommit.current = null
    if (commit) commit()
  }

  // Animate zoom with GPU-composited CSS transform and commit SVG dimensions once when settled
  // to avoid per-frame SVG/WKWebView layout reflows.
  function zoomBy(delta: number, event?: WheelEvent) {
    const el = viewport.current
    const svg = graph.current
    const reset = delta === 0
    const next = reset ? 100 : Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(target.current) + delta))
    if (!reset && target.current === next) return
    if (frame.current !== null) stopZoom()
    target.current = next
    setZoom(next)
    if (!el || !svg || !width) return
    const rect = el.getBoundingClientRect()
    const start = svg.getBoundingClientRect()
    const x = event ? event.clientX - rect.left : el.clientWidth / 2
    const y = event ? event.clientY - rect.top : el.clientHeight / 2
    const left = el.scrollLeft
    const top = el.scrollTop
    const baseScale = start.width / width || visualScale.current || 1
    const endScale = next / 100
    const ratio = endScale / baseScale
    const anchorX = x + rect.left - start.left
    const anchorY = y + rect.top - start.top
    const endLeft = reset ? 0 : Math.max(0, anchorX * ratio - x)
    const endTop = reset ? 0 : Math.max(0, (y + top) * ratio - y)

    const commitScale = (finalScale: number, scrollLeft: number, scrollTop: number) => {
      clearTransform(svg)
      svg.setAttribute('width', String(width * finalScale))
      svg.setAttribute('height', String(height * finalScale))
      el.scrollLeft = scrollLeft
      el.scrollTop = scrollTop
      visualScale.current = finalScale
    }

    if (prefersReducedMotion() || !start.width) {
      commitScale(endScale, endLeft, endTop)
      return
    }

    const began = performance.now()
    let currentProgress = 0
    svg.style.transformOrigin = '0 0'
    svg.style.willChange = 'transform'

    pendingCommit.current = () => {
      const factor = baseScale + (endScale - baseScale) * currentProgress
      const settled = Math.max(0.1, Math.round(factor * 1000) / 10)
      commitScale(settled / 100, left + (endLeft - left) * currentProgress, top + (endTop - top) * currentProgress)
      target.current = settled
      setZoom(settled)
    }

    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - began) / 180))
      const eased = 1 - (1 - t) ** 3
      currentProgress = eased
      if (t >= 1) {
        frame.current = null
        pendingCommit.current = null
        commitScale(endScale, endLeft, endTop)
        return
      }
      const factor = baseScale + (endScale - baseScale) * eased
      const rel = factor / baseScale
      const tx = reset ? left * eased : anchorX * (1 - rel)
      const ty = reset ? top * eased : anchorY * (1 - rel)
      svg.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${rel})`
      visualScale.current = factor
      frame.current = requestAnimationFrame(step)
    }

    frame.current = requestAnimationFrame(step)
  }

  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) {
      stopZoom()
      return
    }
    event.preventDefault()
    if (event.deltaY) zoomBy(event.deltaY < 0 ? 10 : -10, event)
  })

  useLayoutEffect(() => {
    const el = viewport.current
    const svg = graph.current
    if (!el || !svg) return
    clearTransform(svg)
    const scale = target.current / 100
    visualScale.current = scale
    svg.setAttribute('width', String(width * scale))
    svg.setAttribute('height', String(height * scale))
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
      pendingCommit.current = null
      clearTransform(svg)
    }
  }, [width, height])

  function fit() {
    const el = viewport.current
    if (!el || !width || !height) return
    const percent = Math.min(el.clientWidth / width, el.clientHeight / height, 1) * 100
    const next = Math.max(0.1, Math.floor(percent * 10) / 10)
    stopZoom()
    target.current = next
    visualScale.current = next / 100
    setZoom(next)
    if (graph.current) {
      clearTransform(graph.current)
      graph.current.setAttribute('width', String((width * next) / 100))
      graph.current.setAttribute('height', String((height * next) / 100))
    }
    el.scrollLeft = 0
    el.scrollTop = 0
  }

  return { viewport, graph, zoom, zoomBy, stopZoom, fit }
}
