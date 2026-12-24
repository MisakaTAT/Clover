import { z } from 'zod'
import type {
  CreateEnvironmentInput,
  EnvironmentConnection,
  EnvironmentSummary,
  SshConfigHost,
} from '@/types/app-bindings'

export type Environment = EnvironmentSummary

const fields = z.object({
  name: z.string().trim().min(1, 'ui.env.requiredName'),
  group_name: z.string().trim(),
  tags: z.string(),
  kind: z.enum(['local', 'ssh', 'tcp_tls']),
  socket_path: z.string().trim(),
  host: z.string().trim(),
  port: z.string().trim(),
  username: z.string().trim(),
  auth_type: z.enum(['password', 'key_file', 'agent']),
  password: z.string(),
  key_path: z.string().trim(),
  passphrase: z.string(),
  proxy_jump: z.string().trim().nullable(),
  docker_host_override: z.string().trim(),
  endpoint: z.string().trim(),
  tls_verify: z.boolean(),
  ca_cert_pem: z.string().trim(),
  client_cert_pem: z.string().trim(),
  client_key_pem: z.string().trim(),
})
export type EnvironmentFormValues = z.infer<typeof fields>
export const connectionFields = fields.omit({ name: true, group_name: true, tags: true }).keyof().options

const validPort = (port: string) => /^\d+$/.test(port) && Number(port) > 0 && Number(port) <= 65535
const ipv6 = z.ipv6()
const validHost = (host: string) => /^(?!-)[\p{L}\p{N}_.-]+$/u.test(host) || ipv6.safeParse(host).success

function validAuthority(value: string, requirePort: boolean) {
  const match = /^(?:\[([^\]]+)\]|([^:[\]]+))(?::(\d+))?$/.exec(value)
  if (!match || (match[1] ? !ipv6.safeParse(match[1]).success : !validHost(match[2]))) return false
  return match[3] ? validPort(match[3]) : !requirePort
}

function validEndpoint(value: string, ssh = false) {
  const parts = /^(tcp|https?):\/\/([^/]+)\/?$/.exec(value)
  return (
    !!parts &&
    (parts[1] === 'tcp' || parts[1] === (ssh ? 'http' : 'https')) &&
    validAuthority(parts[2], parts[1] === 'tcp')
  )
}

function validJump(value: string) {
  return value.split(',').every((part) => {
    const match = /^(?:[^@:\s/[\]]+@)?([^@]+)$/.exec(part.trim())
    return !!match && validAuthority(match[1], false)
  })
}

const unixSocket = /^(?:unix:\/\/)?\/.+/
const namedPipe = /^(?:npipe:\/\/)?[\\/]{2}\.[\\/]pipe[\\/].+/
const certificates = /^(?:-----BEGIN CERTIFICATE-----\s+[a-zA-Z0-9+/=\s]+-----END CERTIFICATE-----\s*)+$/
const privateKey = /^-----BEGIN ((?:RSA |EC )?PRIVATE KEY)-----\s+[a-zA-Z0-9+/=\s]+-----END \1-----$/

export function environmentFormSchema(previous?: Environment['connection']) {
  const previousCert = previous?.kind === 'tcp_tls' && previous.client_cert_pem
  return fields.superRefine((v, ctx) => {
    const issue = (field: keyof EnvironmentFormValues, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message })
    switch (v.kind) {
      case 'local':
        if (!v.socket_path && previous?.kind === 'local' && previous.socket_path === null) break
        if (!unixSocket.test(v.socket_path) && !namedPipe.test(v.socket_path))
          issue('socket_path', 'ui.env.invalidSocket')
        break
      case 'ssh':
        if (!validHost(v.host)) issue('host', 'ui.env.invalidHost')
        if (!validPort(v.port)) issue('port', 'ui.validation.portRange')
        if (!v.username || /\s/.test(v.username)) issue('username', 'ui.validation.username')
        if (v.auth_type === 'key_file' && !v.key_path) issue('key_path', 'ui.validation.keyPath')
        if (
          v.auth_type === 'password' &&
          !v.password.trim() &&
          (previous?.kind !== 'ssh' || previous.auth.type !== 'password')
        )
          issue('password', 'ui.validation.password')
        if (v.proxy_jump !== null && !validJump(v.proxy_jump)) issue('proxy_jump', 'ui.env.invalidJump')
        if (
          v.docker_host_override &&
          v.docker_host_override !== 'fd://' &&
          !/^unix:\/\/\/.+/.test(v.docker_host_override) &&
          !validEndpoint(v.docker_host_override, true)
        )
          issue('docker_host_override', 'ui.env.invalidOverride')
        break
      case 'tcp_tls':
        if (!validEndpoint(v.endpoint)) issue('endpoint', 'ui.env.invalidEndpoint')
        for (const field of ['ca_cert_pem', 'client_cert_pem'] as const) {
          if (v[field] && !certificates.test(v[field])) issue(field, 'ui.env.invalidPem')
        }
        if (v.client_key_pem && !privateKey.test(v.client_key_pem)) issue('client_key_pem', 'ui.env.invalidPem')
        // The list exposes the certificate, but never its matching key.
        if (v.client_cert_pem && !v.client_key_pem && !previousCert) issue('client_key_pem', 'ui.env.pair')
        if (!v.client_cert_pem && (v.client_key_pem || previousCert)) issue('client_cert_pem', 'ui.env.pair')
    }
  })
}

export function defaultEnvironmentFormValues(): EnvironmentFormValues {
  return {
    name: '',
    group_name: '',
    tags: '',
    kind: 'local',
    socket_path: '/var/run/docker.sock',
    host: '',
    port: '22',
    username: 'root',
    auth_type: 'agent',
    key_path: '',
    password: '',
    passphrase: '',
    proxy_jump: null,
    docker_host_override: '',
    endpoint: '',
    tls_verify: true,
    ca_cert_pem: '',
    client_cert_pem: '',
    client_key_pem: '',
  }
}

export function sshConfigToFormValues(host: SshConfigHost): EnvironmentFormValues {
  return {
    ...defaultEnvironmentFormValues(),
    kind: 'ssh',
    name: host.alias,
    host: host.hostname || host.alias,
    port: String(host.port ?? 22),
    username: host.user || 'root',
    auth_type: host.identity_file ? 'key_file' : 'agent',
    key_path: host.identity_file ?? '',
    proxy_jump: host.proxy_jump || null,
  }
}

export function environmentToFormValues(env: Environment): EnvironmentFormValues {
  const c = env.connection
  const base = {
    ...defaultEnvironmentFormValues(),
    name: env.name,
    group_name: env.group_name ?? '',
    tags: env.tags.join(', '),
    kind: c.kind,
  }
  switch (c.kind) {
    case 'local':
      return { ...base, socket_path: c.socket_path ?? '' }
    case 'ssh':
      return {
        ...base,
        host: c.host,
        port: String(c.port),
        username: c.username,
        auth_type: c.auth.type,
        key_path: c.auth.type === 'key_file' ? c.auth.key_path : '',
        proxy_jump: c.proxy_jump || null,
        docker_host_override: c.docker_host_override ?? '',
      }
    case 'tcp_tls':
      return {
        ...base,
        endpoint: c.endpoint,
        tls_verify: c.tls_verify,
        ca_cert_pem: c.ca_cert_pem ?? '',
        client_cert_pem: c.client_cert_pem ?? '',
      }
  }
}

const secret = (value: string) => (value.trim() ? value : null)

export function toEnvironmentInput(v: EnvironmentFormValues): CreateEnvironmentInput {
  return {
    connection: toEnvironmentConnection(v),
    name: v.name.trim(),
    group_name: v.group_name.trim() || null,
    tags: [
      ...new Set(
        v.tags
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean)
      ),
    ],
  }
}

export function toEnvironmentConnection(v: EnvironmentFormValues): EnvironmentConnection {
  const kind = v.kind
  switch (kind) {
    case 'local':
      return { kind, socket_path: v.socket_path.trim() || null }
    case 'ssh':
      return {
        kind,
        host: v.host.trim(),
        port: Number(v.port),
        username: v.username.trim(),
        proxy_jump: v.proxy_jump?.trim() || null,
        docker_host_override: v.docker_host_override.trim() || null,
        auth:
          v.auth_type === 'agent'
            ? { type: 'agent' }
            : v.auth_type === 'password'
              ? { type: 'password', password: secret(v.password) }
              : { type: 'key_file', key_path: v.key_path.trim(), passphrase: secret(v.passphrase) },
      }
    case 'tcp_tls':
      return {
        kind,
        endpoint: v.endpoint.trim(),
        tls_verify: v.tls_verify,
        ca_cert_pem: v.ca_cert_pem.trim() || null,
        client_cert_pem: v.client_cert_pem.trim() || null,
        client_key_pem: v.client_key_pem.trim() || null,
      }
  }
}

export function environmentTypeKey({ connection }: Environment) {
  if (connection.kind === 'tcp_tls') return connection.endpoint.startsWith('tcp://') ? 'ui.env.tcp' : 'ui.env.tcp_tls'
  return connection.kind === 'ssh' ? 'ui.env.ssh' : 'ui.env.local'
}

export function environmentAddress({ connection: c }: Environment) {
  switch (c.kind) {
    case 'local':
      return c.socket_path ?? ''
    case 'ssh':
      return `${c.username}@${c.host}:${c.port}`
    case 'tcp_tls':
      return c.endpoint
  }
}
