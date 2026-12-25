import { describe, it, expect, vi } from 'vitest'
import { createLogFormatter, createLogSearch } from '@/shared/lib/log-view'

it('retains ANSI state between container lines and resets it between independent lines', () => {
  const stream = createLogFormatter('stream')
  const row = createLogFormatter('line')
  for (const format of [stream, row]) {
    const { line, html } = format('\x1b[38;2;12;34;56mstart')
    expect(line).toBe('start')
    expect(html).toContain('color:rgb(12,34,56)')
  }
  expect(stream('next').html).toContain('color:rgb(12,34,56)')
  expect(row('next\x1b[0m').html).toBe('next')
})

describe('log search', () => {
  const lines = [
    { stream: 'stdout', line: 'a.b A.B aab' },
    { stream: 'stderr', line: '错误 404 / 503' },
  ]
  it('escapes literal text and highlights every occurrence independently', () => {
    const search = createLogSearch('a.b', false)(lines)
    expect(search.total).toBe(2)
    expect(search.partsAt(0, 1)).toEqual([
      { value: 'a.b', selected: false },
      { value: ' ' },
      { value: 'A.B', selected: true },
      { value: ' aab' },
    ])
    expect(search.partsAt(1, 1)).toBeUndefined()
  })
  it('locates regex matches and tolerates invalid or zero-width patterns', () => {
    const search = createLogSearch('[0-9]{3}', true)(lines)
    expect(search.total).toBe(2)
    expect(search.rowOf(1)).toBe(1)
    expect(search.partsAt(1, 0)).toEqual([
      { value: '错误 ' },
      { value: '404', selected: true },
      { value: ' / ' },
      { value: '503', selected: false },
    ])
    expect(createLogSearch('[', true)(lines).invalid).toBe(true)
    expect(createLogSearch('(?=.)', true)(lines).total).toBe(0)
  })
  it('reuses counts when the window slides and highlights only the selected occurrence in a dense run', () => {
    const search = createLogSearch('.', true)
    const read = vi.fn(() => 'abcdef')
    const row = {
      stream: 'stdout',
      get line() {
        return read()
      },
    }
    expect(search([lines[0], row]).total).toBe(lines[0].line.length + 6)
    const next = search([row, lines[1]])
    expect(read).toHaveBeenCalledOnce()
    expect(next.rowOf(5)).toBe(0)
    expect(next.rowOf(6)).toBe(1)
    expect(next.partsAt(0, 2)).toEqual([
      { value: 'ab', selected: false },
      { value: 'c', selected: true },
      { value: 'def', selected: false },
    ])
  })
})
