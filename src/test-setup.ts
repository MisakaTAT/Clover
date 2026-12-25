import { notifyManager } from '@tanstack/react-query'
import { act } from 'react'

// Query observers can be notified on a later tick, after the initiating act() has finished.
notifyManager.setNotifyFunction(act)

// Base UI finishes tab, menu and dialog transitions on the next animation frame.
const requestFrame = window.requestAnimationFrame.bind(window)
window.requestAnimationFrame = (callback) => requestFrame((time) => act(() => callback(time)))

class TestResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

globalThis.ResizeObserver = TestResizeObserver
Element.prototype.setPointerCapture = () => {}
Element.prototype.releasePointerCapture = () => {}
Element.prototype.scrollIntoView = () => {}
