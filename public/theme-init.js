;(() => {
  try {
    const stored = window.localStorage.getItem('clover-theme')
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    const isDark = stored === 'dark' || ((stored === null || stored === 'system') && prefersDark)
    const root = document.documentElement
    root.classList.toggle('dark', isDark)
    root.style.colorScheme = isDark ? 'dark' : 'light'
  } catch {
    // Ignore storage access failures before hydration.
  }
})()
