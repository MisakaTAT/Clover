interface ContextMenuGuardOptions {
  isProd: boolean
  target?: Document | HTMLElement
}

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

function resolveEventElement(target: EventTarget | null): Element | null {
  if (target instanceof Element) return target
  if (target instanceof Node) return target.parentElement
  return null
}

function isEditableTarget(element: Element | null): boolean {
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

function hasNonEmptySelection(element: Element | null): boolean {
  const selection = element?.ownerDocument?.defaultView?.getSelection() ?? window.getSelection()
  return Boolean(selection && !selection.isCollapsed && selection.toString().length > 0)
}

function shouldAllowNativeContextMenu(event: Event): boolean {
  const element = resolveEventElement(event.target)
  return isEditableTarget(element) || isSelectableTarget(element) || hasNonEmptySelection(element)
}

export function installContextMenuGuard({ isProd, target = document }: ContextMenuGuardOptions) {
  if (!isProd) return

  target.addEventListener('contextmenu', (event) => {
    if (shouldAllowNativeContextMenu(event)) return
    event.preventDefault()
  })
}
