import { describe, it, expect } from 'vitest'
import {
  defaultStackName,
  envComparison,
  filterStacks,
  parseEnv,
  resolveEnv,
  serializeEnv,
  validStackName,
} from '@/features/stacks/model/env-vars'
import type { StackSummary } from '@/types/app-bindings'

describe('.env', () => {
  it('reads comments, quoted values, escaped characters and export without expanding variables', () => {
    const text = [
      '\uFEFF# heading',
      '',
      'export TOKEN = "a\\t\\"b # c" # note',
      "LITERAL='a\\'b $$'",
      'X=1=2#3  # comment',
      'EMPTY=',
      'PRICE=$$HOME',
    ].join('\r\n')
    expect(parseEnv(text, [{ key: 'TOKEN', value: 'old', secret: true }]).vars).toEqual([
      { key: 'TOKEN', value: 'a\t"b # c', secret: true },
      { key: 'LITERAL', value: "a'b $$", secret: false },
      { key: 'X', value: '1=2#3', secret: false },
      { key: 'EMPTY', value: '', secret: false },
      { key: 'PRICE', value: '$HOME', secret: false },
    ])
  })
  it('round trips values, preserving secret flags by key after reordering', () => {
    const vars = ['', '\\', 'abc', '"quoted"', "a'b", ' \t# x ', '$$VALUE', '\\n', 'a=b', '日本語'].map((value, i) => ({
      key: 'V' + i,
      value,
      secret: i % 2 === 0,
    }))
    expect(parseEnv(serializeEnv(vars), [...vars].reverse()).vars).toEqual(vars)
  })
  it.each(['1X=1', 'BAD-NAME=x', 'A=1\nA=2', 'X', 'X="unterminated', "X='v' stray", 'X="a\\nb"', 'X=x\u0000'])(
    'rejects invalid input %s',
    (line) => {
      expect(parseEnv(line).errorLine).toBeDefined()
    }
  )
  it('validates the structured form before serializing', () => {
    const entry = { key: 'A', value: 'x', secret: true }
    expect(resolveEnv({ vars: [entry, entry] })).toEqual({ errorLine: 2 })
    expect(resolveEnv({ vars: [{ ...entry, key: 'X.Y' }] })).toEqual({ errorLine: 1 })
  })
})

it('combines status, source, and case-insensitive text filters', () => {
  const stack: StackSummary = {
    name: 'API',
    id: '1',
    environment_id: 'dev',
    working_dir: '/srv/project',
    compose_file: 'compose.yml',
    source_type: 'appstore',
    status: 'partial',
    ports: ['8080'],
    volumes: [],
    networks: [],
    source_meta: null,
    created_at: '',
    updated_at: '',
    running_containers: 1,
    total_containers: 2,
    service_count: 2,
    editable: true,
    registered: true,
  }
  const stacks = [stack, { ...stack, name: 'api-b', source_type: 'local' as const, status: 'running' as const }]
  expect(filterStacks(stacks, ' Api ', 'all', 'appstore')).toEqual([stack])
  expect(filterStacks(stacks, '8080', 'partial', 'all')).toEqual([stack])
  expect(filterStacks(stacks, '/srv', 'running', 'appstore')).toEqual([])
  expect(filterStacks(stacks, '', 'all', 'all')).toEqual(stacks)
})

it('normalizes app keys to valid Compose project names', () => {
  expect(defaultStackName('_.Git.Lab_1')).toBe('git-lab_1')
  expect(validStackName(defaultStackName('包'))).toBe(true)
  expect(validStackName('-A')).toBe(false)
})

it('compares env edits without passing old or new protected values to the editor', () => {
  const diff = envComparison(
    [
      { key: 'TOKEN', value: 'old-value', secret: true },
      { key: 'PORT', value: '80', secret: false },
      { key: 'NEW', value: 'hide-me', secret: false },
    ],
    [
      { key: 'TOKEN', value: 'new-value', secret: false },
      { key: 'PORT', value: '443', secret: false },
      { key: 'NEW', value: 'hide-me', secret: true },
    ],
    'changed'
  )
  expect(diff.original).toContain('PORT=80')
  expect(diff.modified).toContain('PORT=443')
  expect(diff.modified.match(/changed/g)).toHaveLength(2)
  expect(JSON.stringify(diff)).not.toMatch(/old-value|new-value|hide-me/)
})
