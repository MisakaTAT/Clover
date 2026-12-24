import { assert, describe, expect, it } from 'vitest'
import {
  defaultEnvironmentFormValues,
  environmentFormSchema,
  environmentToFormValues,
  sshConfigToFormValues,
  toEnvironmentInput,
  type Environment,
} from '@/features/environments/model/environment-schema'

const local = { ...defaultEnvironmentFormValues(), name: ' Local ', tags: 'prod, qa，prod, ', group_name: ' ops ' }
const ssh = { ...local, kind: 'ssh' as const, host: 'server.test', auth_type: 'agent' as const }
const tls = { ...local, kind: 'tcp_tls' as const, endpoint: 'https://docker.test' }
const cert = '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----'
const key = '-----BEGIN PRIVATE KEY-----\nQUJD\n-----END PRIVATE KEY-----'
const schema = environmentFormSchema()

describe('environment form', () => {
  it('normalizes metadata, checks socket paths and excludes inactive fields', () => {
    expect(toEnvironmentInput(schema.parse({ ...local, password: 'hidden', client_key_pem: 'hidden' }))).toEqual({
      name: 'Local',
      group_name: 'ops',
      tags: ['prod', 'qa'],
      connection: { kind: 'local', socket_path: '/var/run/docker.sock' },
    })
    expect(schema.safeParse({ ...local, name: '  ' }).success).toBe(false)
    for (const socket_path of ['', 'docker.sock', 'tcp://external:1234'])
      expect(schema.safeParse({ ...local, socket_path }).success).toBe(false)
    for (const socket_path of ['unix:///run/user/1000/docker.sock', String.raw`\\.\pipe\docker_engine`])
      expect(schema.safeParse({ ...local, socket_path }).success).toBe(true)
  })

  it('checks SSH host, port, authentication, jump and Docker endpoint', () => {
    for (const invalid of [
      { host: '' },
      { host: 'https://host' },
      { username: ' ' },
      { port: '0' },
      { port: '65536' },
      { port: '2.2' },
      { auth_type: 'password' },
      { auth_type: 'key_file' },
      { proxy_jump: 'a,,b' },
      { proxy_jump: 'a:0' },
      { docker_host_override: 'https://host' },
    ]) {
      expect(schema.safeParse({ ...ssh, ...invalid }).success).toBe(false)
    }
    const input = toEnvironmentInput(
      schema.parse({ ...ssh, proxy_jump: 'alice@jump:2222, [::1]', docker_host_override: 'unix:///run/docker.sock' })
    )
    expect(input.connection).toMatchObject({
      kind: 'ssh',
      port: 22,
      auth: { type: 'agent' },
      proxy_jump: 'alice@jump:2222, [::1]',
    })
    const password = toEnvironmentInput(
      schema.parse({ ...ssh, auth_type: 'password', password: ' secret ' })
    ).connection
    assert(password.kind === 'ssh')
    expect(password.auth).toEqual({ type: 'password', password: ' secret ' })
    const keyFile = toEnvironmentInput(
      schema.parse({ ...ssh, auth_type: 'key_file', key_path: ' /id ', passphrase: 'abc' })
    ).connection
    assert(keyFile.kind === 'ssh')
    expect(keyFile.auth).toEqual({ type: 'key_file', key_path: '/id', passphrase: 'abc' })
  })

  it('validates TCP/TLS authorities and optional PEM pairs', () => {
    for (const endpoint of [
      'http://bad',
      'tcp://host',
      'tcp://host:0',
      'https://',
      'https://host/path',
      'https://user@host',
      'https://host:65536',
    ]) {
      expect(schema.safeParse({ ...tls, endpoint }).success).toBe(false)
    }
    expect(schema.safeParse({ ...tls, endpoint: 'tcp://[::1]:2375' }).success).toBe(true)
    expect(schema.safeParse({ ...tls, client_cert_pem: cert }).success).toBe(false)
    expect(schema.safeParse({ ...tls, client_key_pem: key }).success).toBe(false)
    expect(schema.safeParse({ ...tls, ca_cert_pem: 'invalid' }).success).toBe(false)
    const input = toEnvironmentInput(
      schema.parse({ ...tls, client_cert_pem: cert, ca_cert_pem: cert, client_key_pem: key })
    )
    expect(input.connection).toEqual({
      kind: 'tcp_tls',
      endpoint: tls.endpoint,
      tls_verify: true,
      client_cert_pem: cert,
      ca_cert_pem: cert,
      client_key_pem: key,
    })
  })

  it('never pre-fills secrets and sends null on edits to retain stored values', () => {
    for (const values of [
      { ...ssh, auth_type: 'password', password: 'secret' },
      { ...ssh, auth_type: 'key_file', key_path: '/id', passphrase: 'secret' },
      { ...tls, client_cert_pem: cert, client_key_pem: key },
    ]) {
      const { connection } = toEnvironmentInput(schema.parse(values))
      const env: Environment = {
        connection,
        id: 'id',
        name: 'dev',
        tags: [],
        group_name: null,
        created_at: '',
        updated_at: '',
        connection_revision: 0,
        capabilities: {
          host_shell: false,
          daemon_config: false,
          port_forward: false,
        },
      }
      const edit = environmentToFormValues(env)
      expect(edit).toMatchObject({ password: '', passphrase: '', client_key_pem: '' })
      const next = toEnvironmentInput(environmentFormSchema(connection).parse(edit)).connection
      if (connection.kind === 'tcp_tls') expect(next).toMatchObject({ client_key_pem: null, client_cert_pem: cert })
      else {
        assert(connection.kind === 'ssh' && next.kind === 'ssh')
        if (connection.auth.type === 'key_file')
          expect(next.auth).toEqual({ type: 'key_file', key_path: '/id', passphrase: null })
        else expect(next.auth).toEqual({ type: 'password', password: null })
      }
    }
  })

  it('imports aliases with defaults and prefers an explicit identity file', () => {
    const host = { alias: 'box', hostname: null, user: null, port: null, proxy_jump: null, identity_file: null }
    expect(sshConfigToFormValues(host)).toMatchObject({
      kind: 'ssh',
      name: 'box',
      host: 'box',
      username: 'root',
      port: '22',
      auth_type: 'agent',
    })
    const imported = sshConfigToFormValues({
      ...host,
      hostname: 'example.org',
      user: 'alice',
      port: 2222,
      identity_file: '~/.ssh/id',
      proxy_jump: 'jump',
    })
    expect(imported).toMatchObject({
      name: 'box',
      host: 'example.org',
      username: 'alice',
      port: '2222',
      auth_type: 'key_file',
      key_path: '~/.ssh/id',
      proxy_jump: 'jump',
    })
    expect(schema.safeParse(imported).success).toBe(true)
  })
})
