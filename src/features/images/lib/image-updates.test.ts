import { it, expect } from 'vitest'
import { imageUpdateKey, indexUpdates, updateBadges } from '@/features/images/lib/image-updates'

it('matches docker hub aliases, ports and implicit latest but preserves distinct tags', () => {
  const index = indexUpdates([
    {
      image: 'nginx:latest',
      status: 'update_available',
      remote_digest: 'sha256:2',
      local_digest: 'sha256:1',
      checked_at: 'now',
      error: null,
      error_detail: null,
    },
  ])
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

it('does not report unknown digests or failures as current', () => {
  expect(updateBadges.up_to_date.tone).toBe('success')
  expect(updateBadges.update_available.tone).toBe('warning')
  expect(updateBadges.error.tone).toBe('danger')
  expect(updateBadges.unknown.tone).toBe('muted')
})
