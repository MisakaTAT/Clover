import { describe, it, expect } from 'vitest'
import {
  filterLogs,
  limitLogLine,
  logAssembler,
  logHistory,
  logQuery,
  maxLogLines,
} from '@/features/containers/lib/log-view'

describe('container logs', () => {
  const lines = [
    { stream: 'stdout', line: 'a.b A.B aab' },
    { stream: 'stderr', line: '错误 404 / 503' },
  ]
  it('bounds unterminated lines, row count and total text including ANSI markup', () => {
    const buffer = logAssembler()
    const chunk = 'x'.repeat(32 * 1024)
    for (let i = 0; i < 32; i++) buffer.push('stdout', chunk)
    expect(buffer.finish()[0].line).toBe('…' + chunk.slice(1))
    expect(limitLogLine('💚' + chunk.slice(2) + 'x')).toBe('…' + chunk.slice(1))
    const history = logHistory()
    for (let i = 0; i < maxLogLines + 1; i++) history.append({ line: String(i) })
    expect(history.snapshot()[0].line).toBe('1')
    for (let i = 0; i < 33; i++) history.append({ line: chunk, html: chunk })
    expect(history.snapshot()).toHaveLength(32)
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
