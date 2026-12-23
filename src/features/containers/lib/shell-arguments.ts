import i18n from '@/app/i18n'

// Tokenize only. A Docker CLI paste must be a single literal command. In CMD
// fields operators are ordinary characters passed directly to the container.
export function splitArguments(input: string, cli = false): string[] {
  const text = input.replace(/\r\n/g, '\n').trim()
  const words: string[] = []
  let quote = ''
  let word = ''
  let started = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\\' && quote !== "'") {
      const next = text[++i]
      if (next === undefined) throw new Error(i18n.t('ui.run.invalidQuotes'))
      if (next === '\n') continue
      if (quote === '"' && !/["\\$`]/.test(next)) word += '\\'
      word += next
      started = true
    } else if (quote && ch === quote) {
      quote = ''
    } else if (!quote && (ch === "'" || ch === '"')) {
      quote = ch
      started = true
    } else if (cli && ((!quote && /[\n;&|<>()]/.test(ch)) || (quote !== "'" && /[$`]/.test(ch)))) {
      throw new Error(i18n.t('ui.run.shellUnsupported'))
    } else if (!quote && /\s/.test(ch)) {
      if (started) words.push(word)
      word = ''
      started = false
    } else {
      word += ch
      started = true
    }
  }
  if (quote) throw new Error(i18n.t('ui.run.invalidQuotes'))
  if (started) words.push(word)
  return words
}

export function joinArguments(args: { value: string }[]) {
  return args
    .map(({ value }) => (/^[\w./:@=-]+$/.test(value) ? value : "'" + value.replace(/'/g, "'\\''") + "'"))
    .join(' ')
}
