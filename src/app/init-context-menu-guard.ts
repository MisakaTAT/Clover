const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

const NATIVE_EDITOR_SELECTOR = '.monaco-editor, .monaco-hover, .xterm'

export function resolveEventElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target
  if (target instanceof Node) return target.parentElement
  return null
}

export function isEditableTarget(element: Element | null): boolean {
  const editable = element?.closest(
    'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'
  )
  if (!editable) return false
  if (editable instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(editable.type)
  return true
}

function isSelectableTarget(element: Element | null): boolean {
  const nearest = element?.closest('.select-text, .select-all, .select-none')
  return Boolean(nearest && !nearest.classList.contains('select-none'))
}

function isNativeEditorTarget(element: Element | null): boolean {
  return Boolean(element?.closest(NATIVE_EDITOR_SELECTOR))
}

function isNativeSelectionZone(element: Element | null): boolean {
  return isEditableTarget(element) || isNativeEditorTarget(element) || isSelectableTarget(element)
}

export function installContextMenuGuard({
  isProd,
  target = window,
}: {
  isProd: boolean
  target?: Window | Document | HTMLElement
}): () => void {
  if (!isProd) return () => {}

  const controller = new AbortController()
  target.addEventListener('contextmenu', (event) => event.preventDefault(), { signal: controller.signal })
  return () => controller.abort()
}

export function installSelectionGuard({ target = document }: { target?: Document | HTMLElement } = {}): () => void {
  const doc = target instanceof Document ? target : target.ownerDocument
  const controller = new AbortController()
  const options = { signal: controller.signal }

  target.addEventListener(
    'selectstart',
    (event) => {
      if (!isNativeSelectionZone(resolveEventElement(event.target))) event.preventDefault()
    },
    options
  )

  target.addEventListener(
    'pointerdown',
    (event) => {
      const button = (event as Partial<MouseEvent>).button
      if (typeof button === 'number' && button !== 0) return
      const selection = doc.defaultView?.getSelection() ?? window.getSelection()
      if (!selection || selection.isCollapsed) return
      if (!isNativeSelectionZone(resolveEventElement(event.target))) selection.removeAllRanges()
    },
    options
  )

  target.addEventListener(
    'keydown',
    (event) => {
      if (!(event instanceof KeyboardEvent) || event.defaultPrevented || event.isComposing) return
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'a') return

      const targetElement = resolveEventElement(event.target)
      const active =
        targetElement && targetElement !== doc.body && targetElement !== doc.documentElement
          ? targetElement
          : doc.activeElement

      if (isEditableTarget(active) || isNativeEditorTarget(active)) return
      event.preventDefault()
    },
    options
  )

  return () => controller.abort()
}
