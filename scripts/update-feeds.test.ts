import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import semver from 'semver'
import { expect, it, vi } from 'vitest'
import config from '../src-tauri/tauri.conf.json'
import { buildManifest, channelManifest, publishVersion, replaceChannel, selectChannels } from './update-feeds.mjs'

const gh = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFileSync: gh }))

const [directFeed] = config.plugins.updater.endpoints

function asset(name: string) {
  return {
    name,
    state: 'uploaded',
    browser_download_url: new URL('../v1.0.0/' + name, directFeed).href,
  }
}

function release(tag_name: string, prerelease = false) {
  return { tag_name, prerelease, draft: false, assets: [asset('latest.json')] }
}

it('leaves stable empty until the first stable release, sorting numeric RC identifiers correctly', () => {
  const rc = release('v1.0.0-rc.10', true)
  expect(selectChannels([rc, release('v1.0.0-rc.2'), release('updater', true)])).toEqual({
    stable: undefined,
    preview: rc,
  })
  const stable = release('v1.0.0')
  expect(selectChannels([rc, stable])).toEqual({ stable, preview: stable })
})

it('publishes maintenance releases without rolling preview back or accepting drafts and partial builds', () => {
  const preview = release('v2.0.0-beta.2', true)
  const stable = release('v1.1.2')
  expect(
    selectChannels([
      { ...release('v3.0.0'), draft: true },
      { ...release('v2.2.0'), assets: [] },
      { ...release('v2.1.0'), assets: [{ name: 'latest.json', state: 'starter' }] },
      release('v1.5.0', true),
      release('v1.7.0-rc.1'),
      release('v1.1.1'),
      stable,
      preview,
    ])
  ).toEqual({ stable, preview })
})

const installers = [
  'Clover_x64.app.tar.gz',
  'Clover_aarch64.app.tar.gz',
  'Clover_1.0.0_x64-setup.exe',
  'Clover_1.0.0_arm64-setup.exe',
  'Clover_1.0.0_amd64.AppImage',
  'Clover_1.0.0_aarch64.AppImage',
  'Clover_1.0.0_amd64.deb',
  'Clover_1.0.0_arm64.deb',
  'Clover-1.0.0-1.x86_64.rpm',
  'Clover-1.0.0-1.aarch64.rpm',
]
const build = {
  ...release('v1.0.0'),
  body: '## Notes',
  published_at: '2026-01-02T00:00:00Z',
  assets: installers.map(asset),
}

it('resumes a public release after an interrupted upload and never overwrites published files', ({
  onTestFinished,
}) => {
  const dir = mkdtempSync(join(tmpdir(), 'clover-publish-'))
  onTestFinished(() => {
    gh.mockReset()
    rmSync(dir, { recursive: true, force: true })
  })
  const tag = 'v' + config.version
  const remote = {
    ...build,
    tag_name: tag,
    prerelease: Boolean(semver.prerelease(tag)),
    immutable: false,
    assets: [] as { name: string; state: string; size: number; digest: string }[],
  }
  const names = [...installers, ...installers.map((name) => name + '.sig'), 'Clover_x64.dmg', 'Clover_aarch64.dmg']
  for (const name of names) writeFileSync(join(dir, name), name)
  let manifest = ''
  let uploads = 0
  gh.mockImplementation((binary: string, [command, action, target, ...args]: string[]) => {
    expect(binary).toBe('gh')
    if (command === 'api') return JSON.stringify(action === '--paginate' ? [[remote]] : remote)
    expect([command, target]).toEqual(['release', tag])
    if (action === 'download') return manifest
    expect(action).toBe('upload')
    expect(args).not.toContain('--clobber')
    uploads++
    for (const path of args) {
      const name = basename(path)
      expect(remote.assets.some((a) => a.name === name)).toBe(false)
      const data = readFileSync(path)
      if (name === 'latest.json') {
        expect(remote.assets).toHaveLength(names.length)
        expect(args).toHaveLength(1)
        manifest = data.toString()
      }
      remote.assets.push({
        name,
        state: 'uploaded',
        size: data.length,
        digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
      })
      if (uploads === 1) throw new Error('interrupted')
    }
  })
  const publish = () => publishVersion(tag, dir)
  remote.prerelease = !remote.prerelease
  expect(publish).toThrow('prerelease status')
  remote.prerelease = !remote.prerelease
  remote.immutable = true
  expect(publish).toThrow('immutable')
  remote.immutable = false
  expect(publish).toThrow('interrupted')
  expect(manifest).toBe('')
  const first = remote.assets[0]
  writeFileSync(join(dir, first.name), 'different')
  expect(publish).toThrow('Conflicting release asset')
  writeFileSync(join(dir, first.name), first.name)
  publish()
  expect(JSON.parse(manifest)).toMatchObject({ notes: build.body, pub_date: build.published_at })
  publish()
  manifest = JSON.stringify({ version: config.version, platforms: {} })
  expect(publish).toThrow('Conflicting published manifest')
  remote.assets.shift()
  expect(publish).toThrow('missing packages')
  expect(uploads).toBe(3)
})

it('pairs each signed installer with its own URL, including all Linux ARM64 bundles', () => {
  const manifest = buildManifest(build, (name: string) => name + '\n')
  expect(manifest).toMatchObject({ version: '1.0.0', notes: build.body, pub_date: build.published_at })
  expect(Object.keys(manifest.platforms)).toHaveLength(16)
  expect(manifest.platforms['linux-aarch64']).toEqual(manifest.platforms['linux-aarch64-appimage'])
  for (const [key, index] of [
    ['darwin-x86_64', 0],
    ['windows-aarch64', 3],
    ['linux-aarch64', 5],
    ['linux-aarch64-deb', 7],
    ['linux-aarch64-rpm', 9],
  ] as const) {
    expect(manifest.platforms[key]).toEqual({
      url: asset(installers[index]).browser_download_url,
      signature: installers[index] + '.sig',
    })
  }
})

it('rejects partial or ambiguous manifests before upload', () => {
  expect(() => buildManifest({ ...build, assets: build.assets.slice(0, -1) }, () => 'sig')).toThrow('linux-aarch64-rpm')
  expect(() => buildManifest(build, () => '')).toThrow('Empty signature')
  expect(() => buildManifest({ ...build, assets: [...build.assets, build.assets[0]] }, () => 'sig')).toThrow(
    'Duplicate'
  )
})

it.each(['stable', 'preview'])('publishes only canonical release URLs for %s', (channel) => {
  const manifest = buildManifest(build, (name: string) => name)
  const { file, body } = channelManifest(channel, manifest)
  expect(file).toBe(channel + '.json')
  expect(JSON.parse(body)).toEqual(manifest)
  const asset = manifest.platforms['darwin-aarch64']
  asset.url = 'https://mirror.example.org/' + asset.url
  expect(() => channelManifest(channel, manifest)).toThrow('Unexpected release download URL')
})

it('rejects a missing platform, a blank signature or a package from a different tag', () => {
  const manifest = buildManifest(build, () => 'sig')
  const rpm = manifest.platforms['linux-aarch64-rpm']
  const original = rpm.url
  rpm.url = original.replace('v1.0.0/', 'v0.9.0/')
  expect(() => channelManifest('stable', manifest)).toThrow('Unexpected release download URL')
  rpm.url = original
  rpm.signature = ' '
  expect(() => channelManifest('stable', manifest)).toThrow('Missing signature')
  delete manifest.platforms['linux-aarch64-rpm']
  expect(() => channelManifest('stable', manifest)).toThrow('Missing signature')
})

it('recovers the last readable channel after interrupted uploads and reports failure', () => {
  const previous = JSON.stringify({ version: '1.0.0' })
  const next = JSON.stringify({ version: '1.0.1' })
  let remote = previous
  const upload = (_: string, content: string) => {
    remote = ''
    if (content === next) throw new Error('interrupted')
    remote = content
  }
  expect(() => replaceChannel('stable.json', next, previous, upload, () => remote)).toThrow('interrupted')
  expect(remote).toBe(previous)
})

it('skips regressions and retries a mismatched readback', () => {
  const previous = JSON.stringify({ version: '1.0.0' })
  const next = JSON.stringify({ version: '1.0.1' })
  const uploads: string[] = []
  const upload = (file: string) => uploads.push(file)
  replaceChannel('preview.json', previous, next, upload, () => previous)
  replaceChannel('stable.json', next, previous, upload, () => (uploads.length === 1 ? previous : next))
  expect(uploads).toEqual(['stable.json', 'stable.json'])
})
