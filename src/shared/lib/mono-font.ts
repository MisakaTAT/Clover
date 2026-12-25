const FALLBACK_MONO_FONT =
  "'Geist Mono Variable', ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Consolas, system-ui, sans-serif, monospace"

let cachedMonoFont: string | null = null

/**
 * 解析 `--app-font-mono` 的实际字体栈。
 * Monaco 的 `sanitizeFontFamily` 会拒收 `var(...)`，因此需要传入已解析的字体列表。
 */
export function resolveMonoFontFamily() {
  if (cachedMonoFont) return cachedMonoFont
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return FALLBACK_MONO_FONT
  const value = getComputedStyle(document.documentElement).getPropertyValue('--app-font-mono').trim()
  if (!value) return FALLBACK_MONO_FONT
  cachedMonoFont = value
  return cachedMonoFont
}
