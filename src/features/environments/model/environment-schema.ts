import { z } from 'zod'
import { endpoint } from '@/shared/lib/endpoint'
import type { EnvironmentInput, EnvironmentConnection, EnvironmentSummary, SshConfigHost } from '@/types/app-bindings'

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
  elevation_mode: z.enum(['none', 'sudo']),
  reuse_ssh_password: z.boolean(),
  sudo_password: z.string(),
  proxy_mode: z.enum(['direct', 'app_settings', 'manual']),
  proxy_url: z.string().trim(),
  proxy_username: z.string().trim(),
  proxy_password: z.string(),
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

function parseAuthority(value: string, requirePort: boolean) {
  const match = /^(?:\[([^\]]+)\]|([^:[\]]+))(?::(\d+))?$/.exec(value)
  if (!match || (match[1] ? !ipv6.safeParse(match[1]).success : !validHost(match[2]))) return null
  if (match[3] ? !validPort(match[3]) : requirePort) return null
  return { host: match[1] || match[2], port: match[3] ? Number(match[3]) : undefined }
}

function parseEndpoint(value: string, ssh = false) {
  const parts = /^(tcp|https?):\/\/([^/]+)\/?$/.exec(value)
  if (!parts || (parts[1] !== 'tcp' && parts[1] !== (ssh ? 'http' : 'https'))) return null
  const address = parseAuthority(parts[2], parts[1] === 'tcp')
  if (!address) return null
  // Match parse_docker_host: wildcard addresses connect to loopback.
  const { host, port = ssh ? 80 : 443 } = address
  const target = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host
  return parts[1] + '://' + endpoint(target, port)
}

function validJump(value: string) {
  return value.split(',').every((part) => {
    const match = /^(?:[^@:\s/[\]]+@)?([^@]+)$/.exec(part.trim())
    return !!match && parseAuthority(match[1], false)
  })
}

const unixSocket = /^(?:unix:\/\/)?\/.+/
const namedPipe = /^(?:npipe:\/\/)?[\\/]{2}\.[\\/]pipe[\\/].+/
const certificates = /^(?:-----BEGIN CERTIFICATE-----\s+[a-zA-Z0-9+/=\s]+-----END CERTIFICATE-----\s*)+$/
const privateKey = /^-----BEGIN ((?:RSA |EC )?PRIVATE KEY)-----\s+[a-zA-Z0-9+/=\s]+-----END \1-----$/

export function isSameEnvironmentTarget(previous: EnvironmentConnection, values: EnvironmentFormValues) {
  if (previous.kind !== values.kind) return false
  switch (previous.kind) {
    case 'local':
      return values.socket_path.trim() === (previous.socket_path ?? '')
    case 'ssh':
      return (
        previous.host === values.host.trim() &&
        previous.port === Number(values.port) &&
        previous.username === values.username.trim() &&
        (previous.proxy_jump ?? null) === (values.proxy_jump?.trim() || null) &&
        (previous.docker_host_override ?? null) === (values.docker_host_override.trim() || null)
      )
    case 'tcp_tls': {
      const endpoint = parseEndpoint(values.endpoint.trim())
      return endpoint !== null && endpoint === parseEndpoint(previous.endpoint.trim())
    }
  }
}

function reuseLoginPassword(v: EnvironmentFormValues) {
  return v.elevation_mode === 'sudo' && v.auth_type === 'password' && v.reuse_ssh_password
}

export function credentialRules(previous: EnvironmentConnection | undefined, v: EnvironmentFormValues) {
  const changed = !!previous && !isSameEnvironmentTarget(previous, v)
  const ssh = previous?.kind === 'ssh' ? previous : undefined
  const sameKey = ssh?.auth.type === 'key_file' && ssh.auth.key_path === v.key_path.trim() && ssh.auth.has_passphrase
  const savedSudo = ssh?.elevation?.has_password
  return {
    changed,
    keepPassword: !changed && ssh?.auth.type === 'password',
    keepPassphrase: !changed && sameKey,
    keepSudo: !changed && savedSudo,
    keepProxy:
      !changed &&
      v.proxy_mode === 'manual' &&
      ssh?.proxy?.mode === 'manual' &&
      ssh.proxy.has_password &&
      ssh.proxy.url === v.proxy_url.trim() &&
      ssh.proxy.username === v.proxy_username.trim(),
    keepClientKey: !changed && previous?.kind === 'tcp_tls' && !!previous.client_cert_pem,
    requirePassphrase: changed && sameKey && v.auth_type === 'key_file',
    requireSudo: changed && savedSudo && v.elevation_mode === 'sudo' && !reuseLoginPassword(v),
  }
}

export function environmentFormSchema(previous?: EnvironmentConnection) {
  return fields.superRefine((v, ctx) => {
    const issue = (field: keyof EnvironmentFormValues, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message })
    const rules = credentialRules(previous, v)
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
        if (v.auth_type === 'password' && !v.password.trim() && !rules.keepPassword)
          issue('password', 'ui.validation.password')
        if (rules.requirePassphrase && !v.passphrase.trim())
          issue('passphrase', 'backend.errors.ssh.passphrase_required.message')
        if (rules.requireSudo && !v.sudo_password.trim())
          issue('sudo_password', 'backend.errors.environment.sudo_password_required.message')
        if (v.proxy_mode === 'manual') {
          const parts = /^(https?|socks5h?):\/\/([^/]+)\/?$/i.exec(v.proxy_url)
          if (!parts || !parseAuthority(parts[2], false))
            issue('proxy_url', 'backend.errors.network_settings.proxy_invalid.message')
          if (v.proxy_username) {
            const bytes = new TextEncoder()
            if (/[:\p{Cc}]/u.test(v.proxy_username) || bytes.encode(v.proxy_username).length > 255)
              issue('proxy_username', 'backend.errors.network_settings.username_invalid.message')
            if (!v.proxy_password && !rules.keepProxy)
              issue('proxy_password', 'backend.errors.network_settings.password_required.message')
            if (
              /\p{Cc}/u.test(v.proxy_password) ||
              (/^socks/i.test(v.proxy_url) && bytes.encode(v.proxy_password).length > 255)
            )
              issue('proxy_password', 'backend.errors.network_settings.password_invalid.message')
          }
        }
        if (v.proxy_jump !== null && !validJump(v.proxy_jump)) issue('proxy_jump', 'ui.env.invalidJump')
        if (
          v.docker_host_override &&
          v.docker_host_override !== 'fd://' &&
          !/^unix:\/\/\/.+/.test(v.docker_host_override) &&
          !parseEndpoint(v.docker_host_override, true)
        )
          issue('docker_host_override', 'ui.env.invalidOverride')
        break
      case 'tcp_tls':
        if (!parseEndpoint(v.endpoint)) issue('endpoint', 'ui.env.invalidEndpoint')
        for (const field of ['ca_cert_pem', 'client_cert_pem'] as const) {
          if (v[field] && !certificates.test(v[field])) issue(field, 'ui.env.invalidPem')
        }
        if (v.client_key_pem && !privateKey.test(v.client_key_pem)) issue('client_key_pem', 'ui.env.invalidPem')
        // The list exposes the certificate, but never its matching key.
        if (v.client_cert_pem && !v.client_key_pem && !rules.keepClientKey) issue('client_key_pem', 'ui.env.pair')
        if (!v.client_cert_pem && (v.client_key_pem || rules.keepClientKey)) issue('client_cert_pem', 'ui.env.pair')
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
    auth_type: 'password',
    key_path: '',
    password: '',
    passphrase: '',
    elevation_mode: 'none',
    reuse_ssh_password: true,
    sudo_password: '',
    proxy_mode: 'direct',
    proxy_url: '',
    proxy_username: '',
    proxy_password: '',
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
        elevation_mode: c.elevation?.mode ?? 'none',
        reuse_ssh_password: c.elevation?.mode !== 'sudo' || (c.elevation.reuse_ssh_password ?? false),
        key_path: c.auth.type === 'key_file' ? c.auth.key_path : '',
        proxy_mode: c.proxy?.mode ?? 'direct',
        proxy_url: c.proxy?.url ?? '',
        proxy_username: c.proxy?.username ?? '',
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

export function toEnvironmentInput(v: EnvironmentFormValues): EnvironmentInput {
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
    case 'ssh': {
      const reuse = reuseLoginPassword(v)
      const manual = v.proxy_mode === 'manual'
      const proxyUser = manual ? v.proxy_username.trim() || null : null
      return {
        kind,
        elevation: {
          mode: v.elevation_mode,
          reuse_ssh_password: reuse,
          has_password: false,
          password: v.elevation_mode === 'sudo' && !reuse ? secret(v.sudo_password) : null,
        },
        host: v.host.trim(),
        port: Number(v.port),
        username: v.username.trim(),
        proxy: {
          mode: v.proxy_mode,
          url: manual ? v.proxy_url.trim() : '',
          username: proxyUser,
          password: proxyUser ? v.proxy_password || null : null,
          has_password: false,
        },
        proxy_jump: v.proxy_jump?.trim() || null,
        docker_host_override: v.docker_host_override.trim() || null,
        auth:
          v.auth_type === 'agent'
            ? { type: 'agent' }
            : v.auth_type === 'password'
              ? { type: 'password', password: secret(v.password) }
              : {
                  type: 'key_file',
                  key_path: v.key_path.trim(),
                  passphrase: secret(v.passphrase),
                  has_passphrase: false,
                },
      }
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
