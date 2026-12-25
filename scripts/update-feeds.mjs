import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import semver from 'semver'
import { isValidVersion } from './release-version.mjs'
import config from '../src-tauri/tauri.conf.json' with { type: 'json' }

const [directFeed] = config.plugins.updater.endpoints
const directBase = new URL('../', directFeed).href
const defaultRepoBase = new URL('../../', directBase).href

function currentRepoBase() {
  if (!process.env.GITHUB_REPOSITORY) return defaultRepoBase
  const server = (process.env.GITHUB_SERVER_URL || 'https://github.com').replace(/\/+$/, '')
  return `${server}/${process.env.GITHUB_REPOSITORY}/`
}

export function previousReleaseTag(releases, tag) {
  return releases
    .filter(
      (r) =>
        !r.draft &&
        r.tag_name.startsWith('v') &&
        isValidVersion(r.tag_name.slice(1)) &&
        semver.lt(r.tag_name, tag)
    )
    .sort((a, b) => semver.rcompare(a.tag_name, b.tag_name))[0]?.tag_name
}

export function appendFullChangelog(body, previousTag, tag, repoBase = currentRepoBase()) {
  const current = body ?? ''
  if (!previousTag) return current
  const compareUrl = new URL(`compare/${previousTag}...${tag}`, repoBase).href
  if (/\*\*Full Changelog\*\*:/i.test(current) || current.includes(compareUrl)) return current
  const line = `**Full Changelog**: ${compareUrl}`
  const trimmed = current.trimEnd()
  return trimmed ? `${trimmed}\n\n${line}` : line
}

const bundles = [
  ['darwin', 'app', '.app.tar.gz'],
  ['windows', 'nsis', '-setup.exe'],
  ['linux', 'appimage', '.AppImage'],
  ['linux', 'deb', '.deb'],
  ['linux', 'rpm', '.rpm'],
]

// Collect signatures after all matrix jobs finish. No job has to merge another job's partial latest.json.
export function buildManifest(release, readSignature) {
  const version = semver.valid(release.tag_name)
  if (!version || release.draft) throw new Error('Invalid release ' + release.tag_name)
  const platforms = {}
  for (const asset of release.assets) {
    if (asset.state !== 'uploaded') continue
    const bundle = bundles.find(([, , suffix]) => asset.name.endsWith(suffix))
    if (!bundle) continue
    const [os, installer] = bundle
    const arch = /[_.-](arm64|aarch64)[.-]/i.test(asset.name)
      ? 'aarch64'
      : /[_.-](x64|amd64|x86_64)[.-]/i.test(asset.name)
        ? 'x86_64'
        : null
    if (!arch) throw new Error('Unknown architecture for ' + asset.name)
    const signature = readSignature(asset.name + '.sig').trim()
    if (!signature) throw new Error('Empty signature for ' + asset.name)
    const target = os + '-' + arch
    const key = target + '-' + installer
    if (platforms[key]) throw new Error('Duplicate installer for ' + key)
    platforms[key] = { url: asset.browser_download_url, signature }
    if (os !== 'linux' || installer === 'appimage') platforms[target] = platforms[key]
  }
  for (const [os, installer] of bundles) {
    for (const arch of ['x86_64', 'aarch64']) {
      const key = [os, arch, installer].join('-')
      if (!platforms[key]) throw new Error('Missing signed installer for ' + key)
    }
  }
  return { version, notes: release.body ?? '', pub_date: release.published_at, platforms }
}

export function channelManifest(channel, manifest) {
  const { version, platforms } = manifest
  if (!isValidVersion(version)) throw new Error('Invalid channel version')
  const base = directBase + 'v' + version + '/'
  for (const [os, installer, suffix] of bundles) {
    for (const arch of ['x86_64', 'aarch64']) {
      const target = os + '-' + arch
      const key = target + '-' + installer
      const asset = platforms[key]
      if (!asset?.signature?.trim()) throw new Error('Missing signature for ' + key)
      if (!asset.url.startsWith(base) || !asset.url.endsWith(suffix) || asset.url.slice(base.length).includes('/'))
        throw new Error('Unexpected release download URL for ' + key)
      if (os !== 'linux' || installer === 'appimage') {
        if (platforms[target]?.url !== asset.url || platforms[target]?.signature !== asset.signature)
          throw new Error('Invalid fallback for ' + target)
      }
    }
  }
  return { file: channel + '.json', body: JSON.stringify(manifest, null, 2) }
}

export function selectChannels(releases) {
  const eligible = releases
    .filter(
      (r) =>
        !r.draft &&
        r.tag_name.startsWith('v') &&
        isValidVersion(r.tag_name.slice(1)) &&
        r.assets.some((asset) => asset.name === 'latest.json' && asset.state === 'uploaded')
    )
    .sort((a, b) => semver.rcompare(a.tag_name, b.tag_name))
  return {
    stable: eligible.find((r) => !r.prerelease && !semver.prerelease(r.tag_name)),
    preview: eligible[0],
  }
}

function gh(...args) {
  return execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

function listReleases() {
  return JSON.parse(gh('api', '--paginate', '--slurp', 'repos/{owner}/{repo}/releases?per_page=100')).flat()
}

function checkRelease(release, tag) {
  if (release?.tag_name !== tag || release.prerelease !== Boolean(semver.prerelease(tag)))
    throw new Error('Unexpected release tag or prerelease status for ' + tag)
}

function missingPackages(release, names, digest) {
  const missing = []
  for (const name of names) {
    const asset = release.assets.find((item) => item.name === name)
    if (!asset) missing.push(name)
    else if (asset.state !== 'uploaded' || !asset.size || asset.digest !== digest(name))
      throw new Error('Conflicting release asset: ' + name)
  }
  return missing
}

export function publishVersion(tag, dir = 'release-assets') {
  if (tag !== 'v' + config.version || !isValidVersion(config.version)) throw new Error('Unexpected release tag')
  const releases = listReleases()
  const previousTag = previousReleaseTag(releases, tag)
  let release = releases.find((item) => item.tag_name === tag)
  if (!release) {
    gh(
      'release',
      'create',
      tag,
      '--verify-tag',
      '--draft',
      '--title',
      'Clover ' + tag,
      '--generate-notes',
      ...(previousTag ? ['--notes-start-tag', previousTag] : []),
      ...(semver.prerelease(tag) ? ['--prerelease'] : [])
    )
    release = listReleases().find((item) => item.tag_name === tag)
    if (!release?.draft) throw new Error('Expected a new release draft for ' + tag)
  }
  checkRelease(release, tag)
  const names = readdirSync(dir).filter((name) => name !== 'latest.json')
  const assets = names.map((name) => ({
    name,
    state: 'uploaded',
    browser_download_url: directBase + tag + '/' + encodeURIComponent(name),
  }))
  const manifest = buildManifest(
    { ...release, draft: false, published_at: release.published_at ?? new Date().toISOString(), assets },
    (name) => readFileSync(join(dir, name), 'utf8')
  )
  const refresh = () => {
    const current = JSON.parse(gh('api', 'repos/{owner}/{repo}/releases/' + release.id))
    checkRelease(current, tag)
    if (current.draft !== release.draft) throw new Error('Release visibility changed for ' + tag)
    return current
  }
  const digest = (name) =>
    'sha256:' +
    createHash('sha256')
      .update(readFileSync(join(dir, name)))
      .digest('hex')
  const missing = release.draft ? names : missingPackages(release, names, digest)
  const published = !release.draft && release.assets.find((a) => a.name === 'latest.json')
  if (published) {
    if (published.state !== 'uploaded' || !published.size) throw new Error('Incomplete published manifest for ' + tag)
    if (missing.length) throw new Error('Published manifest has missing packages: ' + missing.join(', '))
    const existing = JSON.parse(download(tag, 'latest.json'))
    if (existing.version !== manifest.version || !isDeepStrictEqual(existing.platforms, manifest.platforms))
      throw new Error('Conflicting published manifest for ' + tag)
    return
  }
  if (release.immutable) throw new Error('Cannot complete immutable release ' + tag)

  // A release created in the GitHub UI may already be public. Never overwrite its attachments.
  const flags = release.draft ? ['--clobber'] : []
  if (missing.length) {
    gh('release', 'upload', tag, ...missing.map((name) => join(dir, name)), ...flags)
    const incomplete = missingPackages(refresh(), names, digest)
    if (incomplete.length) throw new Error('Incomplete upload: ' + incomplete.join(', '))
  }
  const notes = appendFullChangelog(release.body, previousTag, tag)
  if (notes !== (release.body ?? '')) {
    gh('release', 'edit', tag, '--notes', notes)
    manifest.notes = notes
  }
  // The channel selector treats latest.json as the completion marker.
  const body = JSON.stringify(manifest, null, 2)
  const path = join(dir, 'latest.json')
  writeFileSync(path, body)
  gh('release', 'upload', tag, path, ...flags)
  if (download(tag, 'latest.json') !== body) throw new Error('Manifest readback failed for ' + tag)
  if (release.draft) gh('release', 'edit', tag, '--draft=false')
}

function download(tag, file) {
  return gh('release', 'download', tag, '--pattern', file, '--output', '-')
}

export function replaceChannel(file, body, previous, upload, read) {
  if (previous === body) return
  if (previous && semver.gt(JSON.parse(previous).version, JSON.parse(body).version)) {
    console.log('Skipping downgrade of ' + file)
    return
  }
  function publish(content) {
    let lastError
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        upload(file, content)
        if (read(file) === content) return
        throw new Error('Readback failed for ' + file)
      } catch (error) {
        lastError = error
      }
    }
    throw lastError
  }
  try {
    publish(body)
  } catch (error) {
    if (previous) publish(previous)
    throw error
  }
}

function publishChannels() {
  const releases = listReleases()
  const channels = selectChannels(releases)
  if (!channels.preview) throw new Error('No published release has a manifest')
  const updater = releases.find((r) => r.tag_name === 'updater')
  if (updater && (!updater.prerelease || updater.draft || updater.immutable)) {
    throw new Error('The updater release must be a mutable, published prerelease')
  }
  if (!updater) {
    gh(
      'release',
      'create',
      'updater',
      '--target',
      process.env.GITHUB_SHA,
      '--title',
      'Clover Update Channels',
      '--prerelease',
      '--latest=false',
      '--notes',
      'Update manifests for Clover stable and preview builds.'
    )
  }
  const errors = []
  for (const [channel, release] of Object.entries(channels)) {
    const file = channel + '.json'
    try {
      const exists = updater?.assets.some((asset) => asset.name === file && asset.state === 'uploaded')
      // Before the first stable release Tauri can explicitly report no update without treating a 404 as success.
      if (!release && exists) continue
      let body = JSON.stringify({ version: '0.0.0', platforms: {} })
      if (release) {
        const manifest = JSON.parse(download(release.tag_name, 'latest.json'))
        if ('v' + manifest.version !== release.tag_name) throw new Error('Invalid manifest for ' + release.tag_name)
        manifest.notes = release.body ?? ''
        manifest.pub_date = release.published_at
        body = channelManifest(channel, manifest).body
      }
      const previous = exists ? download('updater', file) : undefined
      replaceChannel(
        file,
        body,
        previous,
        (name, content) => {
          writeFileSync(name, content)
          gh('release', 'upload', 'updater', name, '--clobber')
        },
        (name) => download('updater', name)
      )
    } catch (error) {
      console.error(file, error.message)
      errors.push(file)
    }
  }
  if (errors.length) throw new Error('Failed channels: ' + errors.join(', '))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'publish') publishVersion(process.env.RELEASE_TAG)
  else if (process.argv[2] === 'channels') publishChannels()
  else throw new Error('Expected publish or channels')
}
