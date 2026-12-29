import { isMap, isPair, isScalar, isSeq, parseDocument, YAMLMap, YAMLSeq, type Document } from 'yaml'

export interface ComposePortEntry {
  hostIp: string
  hostPort: string
  containerPort: string
  protocol: 'tcp' | 'udp'
}

export interface ComposeVolumeEntry {
  source: string
  target: string
  readOnly: boolean
}

export interface ComposeKeyValue {
  key: string
  value: string
}

export interface ComposeHealthcheck {
  enabled: boolean
  test: string
  interval: string
  timeout: string
  retries: string
  startPeriod: string
}

export interface ComposeServiceModel {
  name: string
  image: string
  containerName: string
  restart: string
  hostname: string
  user: string
  workingDir: string
  privileged: boolean
  command: string
  entrypoint: string
  ports: ComposePortEntry[]
  volumes: ComposeVolumeEntry[]
  environment: ComposeKeyValue[]
  envFile: string[]
  networks: string[]
  dependsOn: string[]
  labels: ComposeKeyValue[]
  cpuLimit: string
  memoryLimit: string
  healthcheck: ComposeHealthcheck
  extraKeys: string[]
}

export interface ComposeTopResource {
  name: string
  external: boolean
  driver: string
}

export interface ComposeModel {
  services: ComposeServiceModel[]
  networks: ComposeTopResource[]
  volumes: ComposeTopResource[]
}

export interface ComposeParseResult {
  ok: boolean
  model: ComposeModel | null
  error: { message: string; line?: number } | null
  referencedVars: string[]
  requiredVars: string[]
}

const MODELED_SERVICE_KEYS = new Set([
  'image',
  'container_name',
  'restart',
  'hostname',
  'user',
  'working_dir',
  'privileged',
  'command',
  'entrypoint',
  'ports',
  'volumes',
  'environment',
  'env_file',
  'networks',
  'depends_on',
  'labels',
  'deploy',
  'healthcheck',
])

export function emptyHealthcheck(): ComposeHealthcheck {
  return { enabled: false, test: '', interval: '', timeout: '', retries: '', startPeriod: '' }
}

export function createServiceModel(name: string, patch: Partial<ComposeServiceModel> = {}): ComposeServiceModel {
  return {
    name,
    image: '',
    containerName: '',
    restart: 'unless-stopped',
    hostname: '',
    user: '',
    workingDir: '',
    privileged: false,
    command: '',
    entrypoint: '',
    ports: [],
    volumes: [],
    environment: [],
    envFile: [],
    networks: [],
    dependsOn: [],
    labels: [],
    cpuLimit: '',
    memoryLimit: '',
    healthcheck: emptyHealthcheck(),
    extraKeys: [],
    ...patch,
  }
}

export const SERVICE_SNIPPETS: Record<string, () => ComposeServiceModel> = {
  nginx: () =>
    createServiceModel('web', {
      image: 'nginx:alpine',
      ports: [{ hostIp: '', hostPort: '8080', containerPort: '80', protocol: 'tcp' }],
    }),
  postgres: () =>
    createServiceModel('db', {
      image: 'postgres:16-alpine',
      ports: [{ hostIp: '127.0.0.1', hostPort: '5432', containerPort: '5432', protocol: 'tcp' }],
      volumes: [{ source: 'pgdata', target: '/var/lib/postgresql/data', readOnly: false }],
      environment: [
        { key: 'POSTGRES_USER', value: 'postgres' },
        { key: 'POSTGRES_PASSWORD', value: '${POSTGRES_PASSWORD}' },
        { key: 'POSTGRES_DB', value: 'app' },
      ],
    }),
  redis: () =>
    createServiceModel('redis', {
      image: 'redis:7-alpine',
      ports: [{ hostIp: '127.0.0.1', hostPort: '6379', containerPort: '6379', protocol: 'tcp' }],
      volumes: [{ source: 'redis_data', target: '/data', readOnly: false }],
    }),
  mysql: () =>
    createServiceModel('mysql', {
      image: 'mysql:8',
      ports: [{ hostIp: '127.0.0.1', hostPort: '3306', containerPort: '3306', protocol: 'tcp' }],
      volumes: [{ source: 'mysql_data', target: '/var/lib/mysql', readOnly: false }],
      environment: [
        { key: 'MYSQL_ROOT_PASSWORD', value: '${MYSQL_ROOT_PASSWORD}' },
        { key: 'MYSQL_DATABASE', value: 'app' },
      ],
    }),
  blank: () => createServiceModel('app', { image: 'alpine:latest' }),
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

function asString(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function parsePortShort(raw: string): ComposePortEntry {
  const trimmed = raw.trim()
  let rest = trimmed
  let protocol: 'tcp' | 'udp' = 'tcp'
  const protoMatch = /\/(tcp|udp)$/i.exec(rest)
  if (protoMatch) {
    protocol = protoMatch[1].toLowerCase() === 'udp' ? 'udp' : 'tcp'
    rest = rest.slice(0, -protoMatch[0].length)
  }
  // Handle IPv6 like [::1]:8080:80
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']:')
    if (close > 0) {
      const hostIp = rest.slice(0, close + 1)
      const tail = rest.slice(close + 2)
      const parts = tail.split(':')
      if (parts.length >= 2) {
        return { hostIp, hostPort: parts[0], containerPort: parts[1], protocol }
      }
      return { hostIp, hostPort: '', containerPort: tail, protocol }
    }
  }
  const parts = rest.split(':')
  if (parts.length === 3) {
    return { hostIp: parts[0], hostPort: parts[1], containerPort: parts[2], protocol }
  }
  if (parts.length === 2) {
    return { hostIp: '', hostPort: parts[0], containerPort: parts[1], protocol }
  }
  return { hostIp: '', hostPort: '', containerPort: rest, protocol }
}

function formatPortShort(port: ComposePortEntry): string {
  const base = port.hostIp
    ? `${port.hostIp}:${port.hostPort}:${port.containerPort}`
    : port.hostPort
      ? `${port.hostPort}:${port.containerPort}`
      : port.containerPort
  return port.protocol === 'udp' ? `${base}/udp` : base
}

function parseVolumeShort(raw: string): ComposeVolumeEntry {
  const parts = raw.split(':')
  if (parts.length === 1) return { source: '', target: parts[0], readOnly: false }
  const mode = parts.length >= 3 ? parts[parts.length - 1] : ''
  const readOnly = mode.split(',').includes('ro')
  if (parts.length >= 3 && (mode === 'ro' || mode === 'rw' || mode.includes(','))) {
    return { source: parts.slice(0, -2).join(':'), target: parts[parts.length - 2], readOnly }
  }
  return { source: parts[0], target: parts.slice(1).join(':'), readOnly: false }
}

function formatVolumeShort(vol: ComposeVolumeEntry): string {
  const base = vol.source ? `${vol.source}:${vol.target}` : vol.target
  return vol.readOnly ? `${base}:ro` : base
}

function parseKeyValueNode(node: unknown): ComposeKeyValue[] {
  if (Array.isArray(node)) {
    return node.map((item) => {
      const s = asString(item)
      const eq = s.indexOf('=')
      return eq >= 0 ? { key: s.slice(0, eq), value: s.slice(eq + 1) } : { key: s, value: '' }
    })
  }
  if (node && typeof node === 'object') {
    return Object.entries(node as Record<string, unknown>).map(([key, value]) => ({
      key,
      value: value == null ? '' : asString(value),
    }))
  }
  return []
}

function parseCommand(node: unknown): string {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map((v) => asString(v)).join(' ')
  return ''
}

function parsePorts(node: unknown): ComposePortEntry[] {
  if (!Array.isArray(node)) return []
  return node.map((entry) => {
    if (typeof entry === 'string' || typeof entry === 'number') return parsePortShort(String(entry))
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      return {
        hostIp: asString(obj.host_ip),
        hostPort: asString(obj.published),
        containerPort: asString(obj.target),
        protocol: asString(obj.protocol).toLowerCase() === 'udp' ? 'udp' : 'tcp',
      }
    }
    return { hostIp: '', hostPort: '', containerPort: '', protocol: 'tcp' }
  })
}

function parseVolumes(node: unknown): ComposeVolumeEntry[] {
  if (!Array.isArray(node)) return []
  return node.map((entry) => {
    if (typeof entry === 'string') return parseVolumeShort(entry)
    if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>
      return {
        source: asString(obj.source),
        target: asString(obj.target),
        readOnly: Boolean(obj.read_only),
      }
    }
    return { source: '', target: '', readOnly: false }
  })
}

function parseStringListOrKeys(node: unknown): string[] {
  if (Array.isArray(node)) return node.map((v) => asString(v)).filter(Boolean)
  if (node && typeof node === 'object') return Object.keys(node as Record<string, unknown>)
  if (typeof node === 'string' && node) return [node]
  return []
}

function parseHealthcheck(node: unknown): ComposeHealthcheck {
  if (!node || typeof node !== 'object') return emptyHealthcheck()
  const obj = node as Record<string, unknown>
  if (obj.disable === true) return emptyHealthcheck()
  let test = ''
  if (typeof obj.test === 'string') test = obj.test
  else if (Array.isArray(obj.test)) {
    const parts = obj.test.map((v) => asString(v))
    if (parts[0] === 'NONE') return emptyHealthcheck()
    test = parts[0] === 'CMD-SHELL' ? parts.slice(1).join(' ') : parts.slice(parts[0] === 'CMD' ? 1 : 0).join(' ')
  }
  return {
    enabled: Boolean(test || obj.interval || obj.timeout || obj.retries || obj.start_period),
    test,
    interval: asString(obj.interval),
    timeout: asString(obj.timeout),
    retries: obj.retries != null ? String(obj.retries) : '',
    startPeriod: asString(obj.start_period),
  }
}

export function parseComposeYaml(yamlText: string): ComposeParseResult {
  const { requiredVars, referencedVars } = extractYamlEnvRefs(yamlText)
  if (!yamlText.trim()) {
    return {
      ok: true,
      model: { services: [], networks: [], volumes: [] },
      error: null,
      referencedVars,
      requiredVars,
    }
  }
  const doc = parseDocument(yamlText, { prettyErrors: true })
  if (doc.errors.length > 0) {
    const err = doc.errors[0]
    return {
      ok: false,
      model: null,
      error: { message: err.message, line: err.linePos?.[0]?.line },
      referencedVars,
      requiredVars,
    }
  }
  const raw = doc.toJS() as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      model: null,
      error: { message: 'Compose root must be a YAML mapping' },
      referencedVars,
      requiredVars,
    }
  }

  const services: ComposeServiceModel[] = []
  if (raw.services && typeof raw.services === 'object' && !Array.isArray(raw.services)) {
    for (const [name, entry] of Object.entries(raw.services as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const svc = entry as Record<string, unknown>
      const deploy = svc.deploy as Record<string, unknown> | undefined
      const resources = deploy?.resources as Record<string, unknown> | undefined
      const limits = resources?.limits as Record<string, unknown> | undefined
      const extraKeys = Object.keys(svc).filter((k) => !MODELED_SERVICE_KEYS.has(k))
      services.push({
        name,
        image: asString(svc.image),
        containerName: asString(svc.container_name),
        restart: asString(svc.restart),
        hostname: asString(svc.hostname),
        user: asString(svc.user),
        workingDir: asString(svc.working_dir),
        privileged: Boolean(svc.privileged),
        command: parseCommand(svc.command),
        entrypoint: parseCommand(svc.entrypoint),
        ports: parsePorts(svc.ports),
        volumes: parseVolumes(svc.volumes),
        environment: parseKeyValueNode(svc.environment),
        envFile: parseStringListOrKeys(svc.env_file),
        networks: parseStringListOrKeys(svc.networks),
        dependsOn: parseStringListOrKeys(svc.depends_on),
        labels: parseKeyValueNode(svc.labels),
        cpuLimit: asString(limits?.cpus),
        memoryLimit: asString(limits?.memory),
        healthcheck: parseHealthcheck(svc.healthcheck),
        extraKeys,
      })
    }
  }

  const parseTop = (section: unknown): ComposeTopResource[] => {
    if (!section || typeof section !== 'object' || Array.isArray(section)) return []
    return Object.entries(section as Record<string, unknown>).map(([name, val]) => {
      const obj = val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {}
      return {
        name,
        external: Boolean(obj.external),
        driver: asString(obj.driver),
      }
    })
  }

  return {
    ok: true,
    model: {
      services,
      networks: parseTop(raw.networks),
      volumes: parseTop(raw.volumes),
    },
    error: null,
    referencedVars,
    requiredVars,
  }
}

function ensureRootMap(doc: Document): YAMLMap {
  if (!isMap(doc.contents)) {
    const created = doc.createNode({}) as YAMLMap
    doc.contents = created
    return created
  }
  return doc.contents
}

function ensureSubMap(doc: Document, parent: YAMLMap, key: string): YAMLMap {
  const existing = parent.get(key, true)
  if (isMap(existing)) return existing
  const created = doc.createNode({}) as YAMLMap
  parent.set(key, created)
  return created
}

function setOrDeleteScalar(map: YAMLMap, key: string, value: string) {
  if (value.trim()) map.set(key, value)
  else map.delete(key)
}

function setOrDeleteBool(map: YAMLMap, key: string, value: boolean) {
  if (value) map.set(key, true)
  else map.delete(key)
}

function writeKeyValueNode(doc: Document, map: YAMLMap, key: string, entries: ComposeKeyValue[]) {
  const clean = entries.filter((e) => e.key.trim())
  if (!clean.length) {
    map.delete(key)
    return
  }
  const existing = map.get(key, true)
  // Preserve array style if the user originally wrote KEY=VALUE list; otherwise use mapping.
  if (isSeq(existing)) {
    const seq = doc.createNode(clean.map((e) => (e.value !== '' ? `${e.key}=${e.value}` : e.key))) as YAMLSeq
    map.set(key, seq)
    return
  }
  const target = isMap(existing) ? existing : (doc.createNode({}) as YAMLMap)
  const nextKeys = new Set(clean.map((e) => e.key))
  for (const item of [...target.items]) {
    if (isPair(item) && isScalar(item.key) && !nextKeys.has(String(item.key.value))) {
      target.delete(item.key.value)
    }
  }
  for (const { key: k, value } of clean) {
    target.set(k, value)
  }
  map.set(key, target)
}

function applyServiceToMap(doc: Document, svcMap: YAMLMap, next: ComposeServiceModel) {
  setOrDeleteScalar(svcMap, 'image', next.image)
  setOrDeleteScalar(svcMap, 'container_name', next.containerName)
  setOrDeleteScalar(svcMap, 'restart', next.restart)
  setOrDeleteScalar(svcMap, 'hostname', next.hostname)
  setOrDeleteScalar(svcMap, 'user', next.user)
  setOrDeleteScalar(svcMap, 'working_dir', next.workingDir)
  setOrDeleteBool(svcMap, 'privileged', next.privileged)
  setOrDeleteScalar(svcMap, 'command', next.command)
  setOrDeleteScalar(svcMap, 'entrypoint', next.entrypoint)

  const ports = next.ports.filter((p) => p.containerPort.trim()).map(formatPortShort)
  if (ports.length) svcMap.set('ports', doc.createNode(ports))
  else svcMap.delete('ports')

  const volumes = next.volumes.filter((v) => v.target.trim()).map(formatVolumeShort)
  if (volumes.length) svcMap.set('volumes', doc.createNode(volumes))
  else svcMap.delete('volumes')

  writeKeyValueNode(doc, svcMap, 'environment', next.environment)
  writeKeyValueNode(doc, svcMap, 'labels', next.labels)

  const envFiles = next.envFile.map((s) => s.trim()).filter(Boolean)
  if (envFiles.length) svcMap.set('env_file', doc.createNode(envFiles))
  else svcMap.delete('env_file')

  const networks = next.networks.map((s) => s.trim()).filter(Boolean)
  if (networks.length) {
    const existing = svcMap.get('networks', true)
    if (isMap(existing)) {
      const nextSet = new Set(networks)
      for (const item of [...existing.items]) {
        if (isPair(item) && isScalar(item.key) && !nextSet.has(String(item.key.value))) {
          existing.delete(item.key.value)
        }
      }
      for (const net of networks) {
        if (!existing.has(net)) existing.set(net, null)
      }
    } else {
      svcMap.set('networks', doc.createNode(networks))
    }
  } else {
    svcMap.delete('networks')
  }

  const deps = next.dependsOn.map((s) => s.trim()).filter(Boolean)
  if (deps.length) {
    const existing = svcMap.get('depends_on', true)
    if (isMap(existing)) {
      const nextSet = new Set(deps)
      for (const item of [...existing.items]) {
        if (isPair(item) && isScalar(item.key) && !nextSet.has(String(item.key.value))) {
          existing.delete(item.key.value)
        }
      }
      for (const dep of deps) {
        if (!existing.has(dep)) existing.set(dep, doc.createNode({ condition: 'service_started' }))
      }
    } else {
      svcMap.set('depends_on', doc.createNode(deps))
    }
  } else {
    svcMap.delete('depends_on')
  }

  // deploy.resources.limits (preserve any other deploy keys like replicas/placement)
  const hasLimits = Boolean(next.cpuLimit.trim() || next.memoryLimit.trim())
  if (hasLimits) {
    const deployMap = ensureSubMap(doc, svcMap, 'deploy')
    const resourcesMap = ensureSubMap(doc, deployMap, 'resources')
    const limitsMap = ensureSubMap(doc, resourcesMap, 'limits')
    setOrDeleteScalar(limitsMap, 'cpus', next.cpuLimit)
    setOrDeleteScalar(limitsMap, 'memory', next.memoryLimit)
  } else {
    const deployNode = svcMap.get('deploy', true)
    if (isMap(deployNode)) {
      const resNode = deployNode.get('resources', true)
      if (isMap(resNode)) {
        resNode.delete('limits')
        if (!resNode.items.length) deployNode.delete('resources')
      }
      if (!deployNode.items.length) svcMap.delete('deploy')
    }
  }

  if (next.healthcheck.enabled && next.healthcheck.test.trim()) {
    const hcMap = ensureSubMap(doc, svcMap, 'healthcheck')
    hcMap.set('test', doc.createNode(['CMD-SHELL', next.healthcheck.test.trim()]))
    setOrDeleteScalar(hcMap, 'interval', next.healthcheck.interval)
    setOrDeleteScalar(hcMap, 'timeout', next.healthcheck.timeout)
    setOrDeleteScalar(hcMap, 'start_period', next.healthcheck.startPeriod)
    const retries = Number(next.healthcheck.retries)
    if (next.healthcheck.retries.trim() && Number.isInteger(retries) && retries > 0) {
      hcMap.set('retries', retries)
    } else {
      hcMap.delete('retries')
    }
  } else {
    svcMap.delete('healthcheck')
  }
}

function serializeDoc(doc: Document): string {
  return doc.toString({ indent: 2, lineWidth: 120 })
}

export function updateServiceInYaml(yamlText: string, originalName: string, next: ComposeServiceModel): string {
  const doc = parseDocument(yamlText || 'services: {}\n')
  if (doc.errors.length > 0) return yamlText
  const root = ensureRootMap(doc)
  const services = ensureSubMap(doc, root, 'services')
  const targetName = next.name.trim() || originalName

  if (originalName !== targetName && services.has(originalName)) {
    const pair = services.items.find(
      (item) => isPair(item) && isScalar(item.key) && String(item.key.value) === originalName
    )
    if (pair && isPair(pair) && isScalar(pair.key)) {
      pair.key.value = targetName
    }
  }

  const svcMap = ensureSubMap(doc, services, targetName)
  applyServiceToMap(doc, svcMap, next)
  return serializeDoc(doc)
}

export function addServiceToYaml(yamlText: string, service: ComposeServiceModel): string {
  const doc = parseDocument(yamlText.trim() ? yamlText : 'services:\n')
  if (doc.errors.length > 0) return yamlText
  const root = ensureRootMap(doc)
  const services = ensureSubMap(doc, root, 'services')
  let name = service.name.trim() || 'service'
  let suffix = 2
  while (services.has(name)) {
    name = `${service.name.trim() || 'service'}-${suffix++}`
  }
  const svcMap = doc.createNode({}) as YAMLMap
  applyServiceToMap(doc, svcMap, { ...service, name })
  services.set(name, svcMap)

  // Auto-declare named volumes referenced by the newly added snippet if missing.
  const namedVols = service.volumes
    .map((v) => v.source.trim())
    .filter(
      (src) =>
        src &&
        !src.startsWith('/') &&
        !src.startsWith('.') &&
        !src.startsWith('~') &&
        !src.startsWith('$') &&
        !src.includes('/')
    )
  if (namedVols.length) {
    const topVols = ensureSubMap(doc, root, 'volumes')
    for (const v of namedVols) {
      if (!topVols.has(v)) topVols.set(v, null)
    }
  }
  return serializeDoc(doc)
}

export function removeServiceFromYaml(yamlText: string, serviceName: string): string {
  const doc = parseDocument(yamlText)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return yamlText
  const services = doc.contents.get('services', true)
  if (isMap(services)) services.delete(serviceName)
  return serializeDoc(doc)
}

export function duplicateServiceInYaml(yamlText: string, serviceName: string): string {
  const doc = parseDocument(yamlText)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return yamlText
  const services = doc.contents.get('services', true)
  if (!isMap(services)) return yamlText
  const original = services.get(serviceName, true)
  if (!isMap(original)) return yamlText
  let nextName = `${serviceName}-copy`
  let i = 2
  while (services.has(nextName)) nextName = `${serviceName}-copy-${i++}`
  const cloned = original.clone()
  if (isMap(cloned)) cloned.delete('container_name')
  services.set(nextName, cloned)
  return serializeDoc(doc)
}

export function upsertTopResourceInYaml(
  yamlText: string,
  section: 'networks' | 'volumes',
  originalName: string | null,
  next: ComposeTopResource
): string {
  const doc = parseDocument(yamlText.trim() ? yamlText : 'services: {}\n')
  if (doc.errors.length > 0) return yamlText
  const root = ensureRootMap(doc)
  const map = ensureSubMap(doc, root, section)
  const name = next.name.trim()
  if (!name) return yamlText

  if (originalName && originalName !== name && map.has(originalName)) {
    const pair = map.items.find((item) => isPair(item) && isScalar(item.key) && String(item.key.value) === originalName)
    if (pair && isPair(pair) && isScalar(pair.key)) pair.key.value = name
  }

  if (!next.external && !next.driver.trim()) {
    const existing = map.get(name, true)
    if (isMap(existing)) {
      existing.delete('external')
      existing.delete('driver')
      if (!existing.items.length) map.set(name, null)
    } else {
      map.set(name, null)
    }
  } else {
    const itemMap = ensureSubMap(doc, map, name)
    setOrDeleteBool(itemMap, 'external', next.external)
    setOrDeleteScalar(itemMap, 'driver', next.driver)
  }
  return serializeDoc(doc)
}

export function removeTopResourceFromYaml(yamlText: string, section: 'networks' | 'volumes', name: string): string {
  const doc = parseDocument(yamlText)
  if (doc.errors.length > 0 || !isMap(doc.contents)) return yamlText
  const map = doc.contents.get(section, true)
  if (isMap(map)) {
    map.delete(name)
    if (!map.items.length) doc.contents.delete(section)
  }
  return serializeDoc(doc)
}
