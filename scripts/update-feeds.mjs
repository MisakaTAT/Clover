import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import semver from 'semver'
import config from '../src-tauri/tauri.conf.json' with { type: 'json' }

const [directFeed] = config.plugins.updater.endpoints
const directBase = new URL('../', directFeed).href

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
  for (const [key, asset] of Object.entries(manifest.platforms)) {
    if (!asset.url.startsWith(directBase)) throw new Error('Unexpected release download URL for ' + key)
  }
  return { file: channel + '.json', body: JSON.stringify(manifest, null, 2) }
}

export function selectChannels(releases) {
  const eligible = releases
    .filter(
      (r) =>
        !r.draft &&
        r.tag_name.startsWith('v') &&
        semver.valid(r.tag_name) &&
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

function publishVersion(tag) {
  const release = JSON.parse(gh('api', 'repos/{owner}/{repo}/releases/tags/' + tag))
  if (release.tag_name !== tag) throw new Error('Unexpected release tag')
  gh('release', 'download', tag, '--pattern', '*.sig', '--dir', 'signatures', '--clobber')
  const manifest = buildManifest(release, (name) => readFileSync(resolve('signatures', name), 'utf8'))
  writeFileSync('latest.json', JSON.stringify(manifest, null, 2))
  gh('release', 'upload', tag, 'latest.json', '--clobber')
}

function publishChannels() {
  const releases = JSON.parse(gh('api', '--paginate', '--slurp', 'repos/{owner}/{repo}/releases?per_page=100')).flat()
  const channels = selectChannels(releases)
  if (!channels.preview) throw new Error('No published release has a manifest')
  const updater = releases.find((r) => r.tag_name === 'updater')
  if (updater && (!updater.prerelease || updater.draft || updater.immutable)) {
    throw new Error('The updater release must be a mutable, published prerelease')
  }
  const files = []
  for (const [channel, release] of Object.entries(channels)) {
    if (!release) continue // No stable release yet.
    const tag = release.tag_name
    const manifest = JSON.parse(gh('release', 'download', tag, '--pattern', 'latest.json', '--output', '-'))
    if (semver.valid(manifest.version) !== semver.valid(tag) || !Object.keys(manifest.platforms).length) {
      throw new Error('Invalid manifest for ' + tag)
    }
    const { file, body } = channelManifest(channel, manifest)
    if (updater?.assets.some((asset) => asset.name === file && asset.state === 'uploaded')) {
      const previous = gh('release', 'download', 'updater', '--pattern', file, '--output', '-')
      if (previous === body) continue
      if (semver.gt(JSON.parse(previous).version, manifest.version)) throw new Error('Refusing to roll back ' + file)
    }
    console.log(file + ' -> ' + tag)
    writeFileSync(file, body)
    files.push(file)
  }
  if (!files.length) return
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
      'Update manifests for Clover stable and preview builds.',
      ...files
    )
  } else {
    gh('release', 'upload', 'updater', ...files, '--clobber')
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'manifest') publishVersion(process.env.RELEASE_TAG)
  else if (process.argv[2] === 'channels') publishChannels()
  else throw new Error('Expected manifest or channels')
}
