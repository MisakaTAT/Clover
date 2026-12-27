import { expect, it } from 'vitest'
import { formatMetric, formatSpeed, MISSING_VALUE } from '@/shared/lib/format'

it.each([
  [NaN, MISSING_VALUE],
  [-20, MISSING_VALUE],
  [0, '0 B/s'],
  [123, '123 B/s'],
  [856000, '856 KB/s'],
  [12400000, '12.4 MB/s'],
  [2200000000, '2.2 GB/s'],
  [1500, '1.5 KB/s'],
  [2300000, '2.3 MB/s'],
] as const)('formats %s B/s', (input, expected) => expect(formatSpeed(input)).toBe(expected))

it('distinguishes missing readings from measured zeroes', () => {
  expect(formatMetric(undefined, '%')).toBe(MISSING_VALUE)
  expect(formatMetric(null, 'B/s')).toBe(MISSING_VALUE)
  expect(formatMetric(0, '%')).toBe('0.0%')
  expect(formatMetric(0, 'B/s')).toBe('0 B/s')
})
