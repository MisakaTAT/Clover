import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const errors = []
function check(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name)
    if (entry.isDirectory()) {
      check(file)
      continue
    }
    if (!/\.(?:rs|tsx?)$/.test(file)) continue
    const path = relative(root, file).split(sep).join('/')
    if (path === 'src/types/app-bindings.ts') continue
    const code = readFileSync(file, 'utf8')
    const reject = (pattern, message) => {
      const match = code.match(pattern)
      if (match) errors.push(path + ':' + code.slice(0, match.index).split('\n').length + ' ' + message)
    }
    if (path.startsWith('src/')) {
      reject(/\b(?:serverId|server_id)\b/, 'Use envId for parameters and environment_id for stored fields.')
      if (/^src\/features\/[^/]+\/[^/]+$/.test(path)) errors.push(path + ' belongs in a feature subdirectory.')
      continue
    }
    if (path.endsWith('/commands.rs')) {
      reject(/\bsqlx::|\.db\b/, 'Commands delegate database work to the feature.')
      reject(/\bserver_id\b/, 'Use env_id for environment parameters.')
    } else {
      reject(/#\[tauri::command\b/, 'Place Tauri commands in the feature commands.rs file.')
    }
    if (/^src-tauri\/src\/(?:transport|docker|ssh|db)\//.test(path)) {
      reject(/\bfeatures::\w+::(?!types::|\w+_types::)/, 'Infrastructure can import feature types only.')
    }
  }
}

for (const dir of ['src', 'src-tauri/src']) check(join(root, dir))
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
}
