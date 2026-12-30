export const GEIST_MONO = 'Geist Mono'
export const BUNDLED_GEIST_MONO = GEIST_MONO + ' Variable'
export const SOURCE_CODE_PRO = 'Source Code Pro'
export const BUNDLED_TERMINAL_FONT = SOURCE_CODE_PRO + ' Variable'

let sourceCodeProPromise: Promise<unknown> | null = null

export function ensureSourceCodePro(): Promise<unknown> {
  sourceCodeProPromise ??= import('@fontsource-variable/source-code-pro').catch(() => {
    sourceCodeProPromise = null
  })
  return sourceCodeProPromise
}

const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  'fangsong',
])

const BUNDLED_MAP: Record<string, string> = {
  [SOURCE_CODE_PRO]: BUNDLED_TERMINAL_FONT,
  [GEIST_MONO]: BUNDLED_GEIST_MONO,
}

export function defaultTerminalFont(platform: string) {
  if (platform.startsWith('Win')) return 'Consolas'
  if (platform.startsWith('Mac')) return 'Menlo'
  return 'Liberation Mono'
}

function normalizeFamilyName(name: string) {
  const family = name
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
    .trim()
  if (!family) return ''
  if (family === BUNDLED_TERMINAL_FONT) return SOURCE_CODE_PRO
  if (family === BUNDLED_GEIST_MONO) return GEIST_MONO
  return family
}

function terminalFontFamilies(fontFamily: string, fallbackFont: string | null) {
  const families = new Set<string>()
  for (const name of [fontFamily, fallbackFont].join(',').split(',')) {
    const family = normalizeFamilyName(name)
    if (family) families.add(family)
  }
  families.add(SOURCE_CODE_PRO)
  return [...families]
}

function formatFamily(name: string) {
  const lower = name.toLowerCase()
  if (GENERIC_FAMILIES.has(lower)) return lower
  return JSON.stringify(BUNDLED_MAP[name] ?? name)
}

export function terminalFontFamily(fontFamily: string, fallbackFont: string | null) {
  const seen = new Set<string>()
  const parts: string[] = []
  const push = (name: string) => {
    const formatted = formatFamily(name)
    if (seen.has(formatted)) return
    seen.add(formatted)
    parts.push(formatted)
  }
  for (const name of terminalFontFamilies(fontFamily, fallbackFont)) push(name)
  push('system-ui')
  push('sans-serif')
  push('monospace')
  return parts.join(', ')
}

// Linux lists only monospace fonts. A manually entered family or alias may still resolve in the WebView.
function resolvesInWebView(family: string) {
  if (GENERIC_FAMILIES.has(family.toLowerCase())) return true
  if (typeof CanvasRenderingContext2D === 'undefined') return false
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return false
  const measure = (fallback: string) => {
    context.font = '32px ' + formatFamily(family) + ', ' + fallback
    return context.measureText('Wi0123').width
  }
  return measure('serif') === measure('monospace')
}

export function terminalFontFallback(fontFamily: string, fallbackFont: string | null, fonts: string[]) {
  const missing: string[] = []
  for (const family of terminalFontFamilies(fontFamily, fallbackFont)) {
    const installed = fonts.find((name) => name.toLowerCase() === family.toLowerCase())
    if (family in BUNDLED_MAP || installed || resolvesInWebView(family)) {
      return missing.length ? { missing: missing.join(', '), active: installed ?? family } : null
    }
    missing.push(family)
  }
  return null
}
