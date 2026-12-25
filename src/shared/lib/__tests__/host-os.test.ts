import { expect, it } from 'vitest'
import { getHostOsIcon } from '@/shared/lib/host-os'

it('uses brand colors for supported systems with colored logos', () => {
  for (const id of ['ubuntu', 'openwrt', 'opnsense', 'proxmox', 'windows', 'linux']) {
    const icon = getHostOsIcon(id)
    expect(icon?.path, id).toBeTruthy()
    expect(icon?.hex, id).toMatch(/^[0-9a-f]{6}$/i)
    expect(icon?.monochrome, id).toBeFalsy()
  }
  expect(getHostOsIcon('windows')?.hex).toBe('0078D4')
})

it('uses the theme color for monochrome or low-contrast logos', () => {
  for (const id of ['macos', 'almalinux', 'synology', 'pfsense', 'slackware', 'mxlinux']) {
    const icon = getHostOsIcon(id)
    expect(icon?.path, id).toBeTruthy()
    expect(icon?.monochrome, id).toBe(true)
  }
})

it('leaves missing and unknown systems to the connection icon fallback', () => {
  expect(getHostOsIcon()).toBeUndefined()
  expect(getHostOsIcon(null)).toBeUndefined()
  expect(getHostOsIcon('unknown')).toBeUndefined()
})
