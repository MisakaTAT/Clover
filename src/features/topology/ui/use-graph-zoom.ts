import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { prefersReducedMotion } from '@/shared/lib/motion'

export const MIN_ZOOM = 25
export const MAX_ZOOM = 200

export function useGraphZoom(width: number, height: number, initialZoom: number) {
  const viewport = useRef<HTMLDivElement>(null)
  const graph = useRef<SVGSVGElement>(null)
  const [zoom, setZoom] = useState(initialZoom)
  const target = useRef(initialZoom)
  const frame = useRef<number | null>(null)

  function stopZoom() {
    if (frame.current === null) return
    cancelAnimationFrame(frame.current)
    frame.current = null
    if (graph.current && width) {
      target.current = Math.max(0.1, Math.round((graph.current.getBoundingClientRect().width / width) * 1000) / 10)
      setZoom(target.current)
    }
  }

  // Only resize the SVG viewport on animation frames. Nodes and edges don't need a React render per frame.
  function zoomBy(delta: number, event?: WheelEvent) {
    const el = viewport.current
    const svg = graph.current
    const reset = delta === 0
    const next = reset ? 100 : Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(target.current) + delta))
    if (!reset && target.current === next) return
    target.current = next
    setZoom(next)
    if (!el || !svg || !width) return
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    const rect = el.getBoundingClientRect()
    const start = svg.getBoundingClientRect()
    const x = event ? event.clientX - rect.left : el.clientWidth / 2
    const y = event ? event.clientY - rect.top : el.clientHeight / 2
    const left = el.scrollLeft
    const top = el.scrollTop
    const scale = start.width / width || 1
    const ratio = next / 100 / scale
    const endLeft = reset ? 0 : (x + rect.left - start.left) * ratio - x
    const endTop = reset ? 0 : (y + top) * ratio - y
    const began = performance.now()
    const draw = (progress: number) => {
      const factor = scale + (next / 100 - scale) * progress
      svg.setAttribute('width', String(width * factor))
      svg.setAttribute('height', String(height * factor))
      el.scrollLeft = left + (endLeft - left) * progress
      el.scrollTop = top + (endTop - top) * progress
    }
    function step(now: number) {
      const t = Math.min(1, Math.max(0, (now - began) / 180))
      draw(1 - (1 - t) ** 3)
      frame.current = t < 1 ? requestAnimationFrame(step) : null
    }
    if (prefersReducedMotion() || !start.width) {
      frame.current = null
      draw(1)
    } else {
      frame.current = requestAnimationFrame(step)
    }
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
    svg.setAttribute('width', String((width * target.current) / 100))
    svg.setAttribute('height', String((height * target.current) / 100))
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      if (frame.current !== null) cancelAnimationFrame(frame.current)
      frame.current = null
    }
  }, [width, height])

  function fit() {
    const el = viewport.current
    if (!el || !width || !height) return
    const percent = Math.min(el.clientWidth / width, el.clientHeight / height, 1) * 100
    const next = Math.max(0.1, Math.floor(percent * 10) / 10)
    stopZoom()
    target.current = next
    setZoom(next)
    graph.current?.setAttribute('width', String((width * next) / 100))
    graph.current?.setAttribute('height', String((height * next) / 100))
    el.scrollLeft = 0
    el.scrollTop = 0
  }

  return { viewport, graph, zoom, zoomBy, stopZoom, fit }
}
