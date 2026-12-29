import { isMap, parseDocument } from 'yaml'

export interface ComposeValidationResult {
  ok: boolean
  error: { message: string; line?: number } | null
  referencedVars: string[]
  requiredVars: string[]
}

export const STACK_TEMPLATES: Array<{
  id: string
  yaml: string
  env: Array<{ key: string; value: string; secret: boolean }>
}> = [
  {
    id: 'nginx',
    yaml: `services:\n  web:\n    image: nginx:alpine\n    restart: unless-stopped\n    ports:\n      - "8080:80"\n`,
    env: [],
  },
  {
    id: 'web_postgres',
    yaml: `services:\n  app:\n    image: nginx:alpine\n    restart: unless-stopped\n    ports:\n      - "\${APP_PORT:-8080}:80"\n    depends_on:\n      - db\n  db:\n    image: postgres:16-alpine\n    restart: unless-stopped\n    environment:\n      POSTGRES_USER: postgres\n      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}\n      POSTGRES_DB: app\n    volumes:\n      - pgdata:/var/lib/postgresql/data\nvolumes:\n  pgdata:\n`,
    env: [
      { key: 'APP_PORT', value: '8080', secret: false },
      { key: 'POSTGRES_PASSWORD', value: '', secret: true },
    ],
  },
  {
    id: 'redis_cache',
    yaml: `services:\n  redis:\n    image: redis:7-alpine\n    restart: unless-stopped\n    ports:\n      - "127.0.0.1:6379:6379"\n    volumes:\n      - redis_data:/data\nvolumes:\n  redis_data:\n`,
    env: [],
  },
]

export function extractYamlEnvRefs(yamlText: string): { requiredVars: string[]; referencedVars: string[] } {
  const required = new Set<string>()
  const all = new Set<string>()
  for (let i = 0; i < yamlText.length; i++) {
    if (yamlText[i] !== '$') continue
    if (yamlText[i + 1] === '$') {
      i += 1
      continue
    }
    if (yamlText[i + 1] === '{') {
      const end = yamlText.indexOf('}', i + 2)
      if (end > i + 2 && !yamlText.slice(i + 2, end).includes('\n')) {
        const inner = yamlText.slice(i + 2, end)
        const m = /^([A-Za-z_][A-Za-z0-9_]*)(.*)$/.exec(inner)
        if (m) {
          const [, name, rest] = m
          all.add(name)
          const hasDefault =
            rest.startsWith(':-') || rest.startsWith('-') || rest.startsWith(':+') || rest.startsWith('+')
          if (!hasDefault) required.add(name)
        }
        i = end
      }
    } else {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(yamlText.slice(i + 1))
      if (m) {
        all.add(m[1])
        required.add(m[1])
        i += m[1].length
      }
    }
  }
  return {
    requiredVars: [...required].sort(),
    referencedVars: [...all].sort(),
  }
}

export function validateComposeYaml(yamlText: string): ComposeValidationResult {
  const { requiredVars, referencedVars } = extractYamlEnvRefs(yamlText)
  if (!yamlText.trim()) {
    return { ok: true, error: null, referencedVars, requiredVars }
  }
  const doc = parseDocument(yamlText)
  if (doc.errors.length > 0) {
    const first = doc.errors[0]
    return {
      ok: false,
      error: {
        message: first.message,
        line: first.linePos?.[0]?.line,
      },
      referencedVars,
      requiredVars,
    }
  }
  if (doc.contents != null && !isMap(doc.contents)) {
    return {
      ok: false,
      error: { message: 'Compose file root must be a YAML mapping' },
      referencedVars,
      requiredVars,
    }
  }
  return { ok: true, error: null, referencedVars, requiredVars }
}
