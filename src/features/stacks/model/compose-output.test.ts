import { expect, it } from 'vitest'
import { ComposeOutput, composeDetail } from '@/features/stacks/model/compose-output'

it('updates interleaved layers in place without evicting the first messages', () => {
  const output = new ComposeOutput(256)
  output.write('Image alist Pulling\n 02738d953c6b Pulling fs layer\n 078406decabe Waiting\nwarning: keep me\n')
  for (let i = 0; i < 1000; i++) {
    output.write(' 02738d953c6b Downloading [============================>                     ]  ' + i + 'KB/1MB\n')
  }
  expect(output.text.split('\n')).toEqual([
    'Image alist Pulling',
    '02738d953c6b Downloading [=============>          ]  999KB/1MB',
    '078406decabe Waiting',
    'warning: keep me',
  ])
  expect(output.truncated).toBe(false)
  output.write('078406decabe Already exists\n02738d953c6b Download complete\n02738d953c6b Extracting [=>  ]  1MB/2MB\n')
  expect(output.text.split('\n')[1]).toBe('02738d953c6b Extracting  [===========>            ]  1MB/2MB')
  output.write('02738d953c6b Pull complete\nContainer alist Starting\nContainer alist Started')
  output.finish()
  expect(output.text.split('\n')).toEqual([
    'Image alist Pulling',
    '02738d953c6b Pull complete',
    '078406decabe Already exists',
    'warning: keep me',
    'Container alist Starting',
    'Container alist Started',
  ])
})

it('handles split ANSI controls, redraws, CRLF and a partial last line', () => {
  const output = new ComposeOutput(1024)
  output.write('start\r')
  output.write('\n\x1b[3')
  expect(output.text).toBe('start')
  output.write('2m02738d953c6b Downloading [=>  ]  1MB/2MB\x1b[0m\r')
  expect(output.text).toContain('1MB/2MB')
  output.write('\x1b[2K02738d953c6b Downloading [===')
  expect(output.text.split('\n')).toHaveLength(2)
  output.write('>]  2MB/2MB\r\nold message\rnew message')
  expect(output.text).toContain('2MB/2MB')
  expect(output.text).not.toContain('1MB/2MB')
  expect(output.text.split('\n').pop()).toBe('new message')
  output.write('\n02738d953c6b Pull complete')
  output.finish()
  expect(output.text).toBe('start\n02738d953c6b Pull complete\nnew message')
})

it('preserves repeated warnings and compacts the same progress in a command error', () => {
  const detail = '02738d953c6b Waiting\nwarning\nwarning\n02738d953c6b Downloading 2MB\n02738d953c6b Error: timeout'
  expect(composeDetail(detail)).toBe('02738d953c6b Downloading 2MB\nwarning\nwarning\n02738d953c6b Error: timeout')
})

it('bounds ordinary output and handles an evicted layer appearing again', () => {
  const output = new ComposeOutput(36)
  output.write('02738d953c6b Waiting\n' + 'x'.repeat(70) + '\n')
  expect(output.text).toBe('x'.repeat(36))
  output.write('02738d953c6b Pull complete\n')
  expect(output.text).toBe('02738d953c6b Pull complete')
  expect(output.truncated).toBe(true)
})
