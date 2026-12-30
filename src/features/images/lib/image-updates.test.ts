import { it, expect } from 'vitest'
import { imageUpdateKey, indexUpdates, updateBadges } from '@/features/images/lib/image-updates'

it('matches docker hub aliases, ports and implicit latest but preserves distinct tags', () => {
  const index = indexUpdates(
    [
      {
        image: 'nginx:latest',
        local_image_id: 'sha256:abc',
        status: 'update_available',
        remote_digest: 'sha256:2',
        local_digest: 'sha256:1',
        checked_at: 'now',
        error: null,
        error_detail: null,
      },
    ],
    new Map([['nginx:latest', 'sha256:abc']])
  )
  for (const image of [
    'nginx',
    'docker.io/library/nginx',
    'index.docker.io/nginx:latest',
    'registry-1.docker.io/library/nginx:latest',
  ]) {
    expect(index.get(imageUpdateKey(image))?.status).toBe('update_available')
  }
  expect(imageUpdateKey('localhost:5000/org/api')).toBe('localhost:5000/org/api:latest')
  expect(index.get(imageUpdateKey('ghcr.io/library/nginx'))).toBeUndefined()
  expect(index.get(imageUpdateKey('nginx:old'))).toBeUndefined()
  expect(index.get(imageUpdateKey('nginx@sha256:abc'))).toBeUndefined()
})

it('hides moved, deleted and unverified tags while keeping checks for the same image', () => {
  const row = { image: 'web', status: 'update_available' as const, checked_at: 'now', local_image_id: 'sha256:old' }
  const ids = new Map([['web:latest', 'old']])
  expect(indexUpdates([row], ids).size).toBe(1)
  expect(indexUpdates([{ ...row, local_image_id: null }], ids).size).toBe(0)
  ids.set('web:latest', 'sha256:new')
  expect(indexUpdates([row], ids).size).toBe(0)
  ids.clear()
  expect(indexUpdates([row], ids).size).toBe(0)
})

it('does not report unknown digests or failures as current', () => {
  expect(updateBadges.up_to_date.tone).toBe('info')
  expect(updateBadges.update_available.tone).toBe('success')
  expect(updateBadges.error.tone).toBe('danger')
  expect(updateBadges.unknown.tone).toBe('muted')
})
