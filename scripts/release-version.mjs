import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

export function isValidVersion(version) {
  return VERSION_PATTERN.test(version)
}

function updateJsonVersion(contents, version) {
  const data = JSON.parse(contents)
  data.version = version
  return `${JSON.stringify(data, null, 2)}\n`
}

export function updateCargoTomlVersion(contents, version) {
  const field = /^version = ".*"$/m
  if (!field.test(contents)) throw new Error('Could not find version field in src-tauri/Cargo.toml')
  return contents.replace(field, 'version = "' + version + '"')
}

export async function run(version, root = process.cwd()) {
  if (!version) {
    throw new Error('Usage: pnpm release-version <version>')
  }

  if (!isValidVersion(version)) {
    throw new Error(`Invalid version: ${version}`)
  }

  const packagePath = resolve(root, 'package.json')
  const tauri = resolve(root, 'src-tauri')
  const configPath = resolve(tauri, 'tauri.conf.json')
  const manifestPath = resolve(tauri, 'Cargo.toml')
  const lockPath = resolve(tauri, 'Cargo.lock')
  const files = [manifestPath, lockPath, packagePath, configPath]
  const originals = await Promise.all(files.map((file) => readFile(file, 'utf8')))
  const manifest = updateCargoTomlVersion(originals[0], version)
  const pkg = updateJsonVersion(originals[2], version)
  const config = updateJsonVersion(originals[3], version)
  try {
    await writeFile(manifestPath, manifest)
    // Let Cargo update the workspace version without upgrading registry dependencies.
    execFileSync('cargo', ['update', '--workspace', '--offline'], { cwd: tauri, stdio: 'pipe' })
    await writeFile(packagePath, pkg)
    await writeFile(configPath, config)
  } catch (error) {
    await Promise.all(files.map((file, i) => writeFile(file, originals[i])))
    throw error
  }

  return version
}

async function main() {
  try {
    const version = process.argv[2]
    const nextVersion = await run(version)
    console.log(`Updated release version to ${nextVersion}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(message)
    process.exitCode = 1
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main()
}
