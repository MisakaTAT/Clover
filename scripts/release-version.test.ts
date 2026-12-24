import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isValidVersion, run, updateCargoTomlVersion } from './release-version.mjs'

describe('release-version', () => {
  it('accepts stable and prerelease semver strings', () => {
    expect(isValidVersion('0.1.0')).toBe(true)
    expect(isValidVersion('0.1.0-rc.1')).toBe(true)
    expect(isValidVersion('1.2.3-beta.4')).toBe(true)
  })

  it('rejects invalid version strings', () => {
    expect(isValidVersion('v0.1.0')).toBe(false)
    expect(isValidVersion('0.1')).toBe(false)
    expect(isValidVersion('1.2.3-rc.01')).toBe(false)
    expect(isValidVersion('latest')).toBe(false)
  })

  it('keeps all four release files in sync and rolls back a failed Cargo update', async () => {
    const root = await mkdtemp(join(tmpdir(), 'clover-release-'))
    try {
      const tauri = join(root, 'src-tauri')
      await mkdir(join(tauri, 'src'), { recursive: true })
      await writeFile(join(tauri, 'src/main.rs'), 'fn main() {}')
      const manifest = join(tauri, 'Cargo.toml')
      const lock = join(tauri, 'Cargo.lock')
      const jsonFiles = [join(root, 'package.json'), join(tauri, 'tauri.conf.json')]
      await writeFile(manifest, '[package]\nname = "clover"\nversion = "0.1.0"\nedition = "2024"\n')
      for (const file of jsonFiles) await writeFile(file, '{"name":"clover","version":"0.1.0"}')
      execFileSync('cargo', ['generate-lockfile', '--offline'], { cwd: tauri })
      const version = '0.1.1-rc.1'
      await run(version, root)
      for (const file of jsonFiles)
        expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ name: 'clover', version })
      const tree = execFileSync('cargo', ['tree', '--locked', '--offline', '--depth', '0'], {
        cwd: tauri,
        encoding: 'utf8',
      })
      expect(tree).toContain('clover v' + version)
      const files = [manifest, lock, ...jsonFiles]
      const readAll = () => Promise.all(files.map((file) => readFile(file, 'utf8')))
      await rm(join(tauri, 'src/main.rs'))
      const before = await readAll()
      await expect(run('0.2.0', root)).rejects.toThrow()
      expect(await readAll()).toEqual(before)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('updates Cargo.toml version', () => {
    const input = [
      '[package]',
      'name = "clover"',
      'version = "0.1.0"',
      'edition = "2024"',
      '',
      '[dependencies]',
      'tauri = { version = "2" }',
    ].join('\n')

    const output = updateCargoTomlVersion(input, '0.1.0-rc.1')

    expect(output).toContain('version = "0.1.0-rc.1"')
    expect(output).not.toContain('version = "0.1.0"\nedition')
  })
})
