export const SOURCE_CODE_PRO = 'Source Code Pro'
export const BUNDLED_TERMINAL_FONT = SOURCE_CODE_PRO + ' Variable'

export function defaultTerminalFont(platform: string) {
  if (platform.startsWith('Win')) return 'Consolas'
  if (platform.startsWith('Mac')) return 'Menlo'
  return 'Liberation Mono'
}

function terminalFontFamilies(fontFamily: string, fallbackFont: string | null) {
  const families = new Set<string>()
  for (const name of [fontFamily, fallbackFont].join(',').split(',')) {
    const family = name
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2')
      .trim()
    if (family) families.add(family === BUNDLED_TERMINAL_FONT ? SOURCE_CODE_PRO : family)
  }
  families.add(SOURCE_CODE_PRO)
  return [...families]
}

export function terminalFontFamily(fontFamily: string, fallbackFont: string | null) {
  const quoted = terminalFontFamilies(fontFamily, fallbackFont).map((name) =>
    JSON.stringify(name === SOURCE_CODE_PRO ? BUNDLED_TERMINAL_FONT : name)
  )
  return [...quoted, 'monospace'].join(', ')
}

// Linux lists only monospace fonts. A manually entered family or alias may still resolve in the WebView.
function resolvesInWebView(family: string) {
  if (typeof CanvasRenderingContext2D === 'undefined') return false
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return false
  const measure = (fallback: string) => {
    context.font = '32px ' + JSON.stringify(family) + ', ' + fallback
    return context.measureText('Wi0123').width
  }
  return measure('serif') === measure('monospace')
}

export function terminalFontFallback(fontFamily: string, fallbackFont: string | null, fonts: string[]) {
  const missing: string[] = []
  for (const family of terminalFontFamilies(fontFamily, fallbackFont)) {
    const installed = fonts.find((name) => name.toLowerCase() === family.toLowerCase())
    if (family === SOURCE_CODE_PRO || installed || resolvesInWebView(family)) {
      return missing.length ? { missing: missing.join(', '), active: installed ?? family } : null
    }
    missing.push(family)
  }
  return null
}
