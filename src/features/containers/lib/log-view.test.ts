import { describe, it, expect } from 'vitest'
import { filterLogs, highlightParts, logAssembler, logQuery, searchLogs } from '@/features/containers/lib/log-view'

describe('container logs', () => {
  const lines = [
    { stream: 'stdout', line: 'a.b A.B aab' },
    { stream: 'stderr', line: '错误 404 / 503' },
  ]
  it('escapes literal text and highlights every occurrence independently', () => {
    const { hits, byRow } = searchLogs(lines, 'a.b', false)
    expect(hits).toHaveLength(2)
    expect(highlightParts(lines[0].line, byRow.get(0)!)).toEqual([
      { value: 'a.b', index: 0 },
      { value: ' ' },
      { value: 'A.B', index: 1 },
      { value: ' aab' },
    ])
  })
  it('locates regex matches and tolerates invalid or zero-width patterns', () => {
    expect(searchLogs(lines, '\\d{3}', true).hits).toEqual([
      { row: 1, start: 3, end: 6, index: 0 },
      { row: 1, start: 9, end: 12, index: 1 },
    ])
    expect(searchLogs(lines, '[', true).invalid).toBe(true)
    expect(searchLogs(lines, '(?=.)', true).hits).toEqual([])
  })
  it('filters both live and static lines and builds the same Docker query', () => {
    expect(filterLogs(lines, 'all')).toEqual(lines)
    expect(filterLogs(lines, 'stdout')).toEqual([lines[0]])
    expect(filterLogs(lines, 'stderr')).toEqual([lines[1]])
    expect(logQuery(50, true, 'stderr', 900, 1800000)).toEqual({
      tail: 50,
      timestamps: true,
      stdout: false,
      stderr: true,
      since: 900,
      until: null,
    })
    expect(logQuery(10, false, 'all', 0).since).toBeNull()
  })
  it('keeps partial frames separate across streams', () => {
    const buffer = logAssembler()
    expect(buffer.push('stdout', 'abc')).toEqual([])
    expect(buffer.push('stderr', 'err\r\nmore')).toEqual([{ stream: 'stderr', line: 'err' }])
    expect(buffer.push('stdout', 'def\n')).toEqual([{ stream: 'stdout', line: 'abcdef' }])
    expect(buffer.finish()).toEqual([{ stream: 'stderr', line: 'more' }])
  })
})
