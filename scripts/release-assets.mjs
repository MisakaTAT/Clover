import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import config from '../src-tauri/tauri.conf.json' with { type: 'json' }
import { buildManifest } from './update-feeds.mjs'

const output = 'release-assets'

export function collect(target, source = join('src-tauri/target', target, 'release/bundle'), dir = output) {
  const mac = target.endsWith('-apple-darwin')
  const arch = target.startsWith('aarch64-') ? 'aarch64' : 'x64'
  const suffixes = mac
    ? ['.app.tar.gz', '.dmg']
    : target.endsWith('-msvc')
      ? ['-setup.exe']
      : ['.AppImage', '.deb', '.rpm']
  mkdirSync(dir, { recursive: true })
  const files = readdirSync(source, { recursive: true }).filter(
    (file) => !file.includes('.app/') && !file.includes('.AppDir/')
  )
  for (const suffix of suffixes) {
    const matches = files.filter(
      (file) => file.endsWith(suffix) && (suffix === '.dmg' || files.includes(file + '.sig'))
    )
    if (matches.length !== 1) throw new Error('Expected one ' + suffix + ' for ' + target)
    const file = matches[0]
    // The two macOS builds both produce Clover.app.tar.gz.
    const name = suffix === '.app.tar.gz' ? config.productName + '_' + arch + suffix : basename(file)
    copyFileSync(join(source, file), join(dir, name))
    if (suffix !== '.dmg') copyFileSync(join(source, file + '.sig'), join(dir, name + '.sig'))
  }
}

export function verify(dir = output, updater = config.plugins.updater, version = config.version) {
  const files = readdirSync(dir)
  for (const arch of ['x64', 'aarch64']) {
    if (!files.some((name) => name.endsWith('_' + arch + '.dmg'))) throw new Error('Missing DMG for ' + arch)
  }
  const temp = mkdtempSync(join(tmpdir(), 'clover-verify-'))
  const key = join(temp, 'public.key')
  const sig = join(temp, 'package.minisig')
  try {
    writeFileSync(key, Buffer.from(updater.pubkey, 'base64'))
    buildManifest({ tag_name: 'v' + version, assets: files.map((name) => ({ name, state: 'uploaded' })) }, (name) => {
      const signature = readFileSync(join(dir, name), 'utf8').trim()
      const decoded = Buffer.from(signature, 'base64').toString()
      writeFileSync(sig, decoded)
      execFileSync('minisign', ['-Vm', join(dir, name.slice(0, -4)), '-p', key, '-x', sig])
      const comment = decoded.split(/\r?\n/)[2]
      if (!comment?.split('\t').includes('version:' + version)) throw new Error('Wrong signed version for ' + name)
      return signature
    })
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'collect') collect(process.argv[3])
  else if (process.argv[2] === 'verify') verify()
  else throw new Error('Expected collect or verify')
}
