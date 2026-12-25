import { assert, describe, expect, it } from 'vitest'
import {
  defaultEnvironmentFormValues,
  environmentFormSchema,
  environmentToFormValues,
  isSameEnvironmentTarget,
  toEnvironmentConnection,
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

function saved(connection: Environment['connection']): Environment {
  return {
    connection,
    id: 'id',
    name: 'dev',
    tags: [],
    group_name: null,
    created_at: '',
    updated_at: '',
    connection_revision: 0,
    host_os: null,
    capabilities: {
      host_shell: false,
      daemon_config: false,
      port_forward: false,
    },
  }
}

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
    expect(keyFile.auth).toEqual({ type: 'key_file', key_path: '/id', passphrase: 'abc', has_passphrase: false })
  })

  it('defaults SSH to direct and sends manual proxy details only when active', () => {
    const direct = toEnvironmentConnection(ssh)
    assert(direct.kind === 'ssh')
    expect(direct.proxy?.mode).toBe('direct')
    expect(environmentToFormValues(saved({ ...direct, proxy: undefined })).proxy_mode).toBe('direct')
    for (const proxy_mode of ['direct', 'app_settings']) {
      const values = schema.parse({
        ...ssh,
        proxy_mode,
        proxy_url: 'ignored',
        proxy_username: 'name',
        proxy_password: 'hidden',
      })
      expect(toEnvironmentConnection(values)).toMatchObject({
        proxy: { mode: proxy_mode, url: '', username: null, password: null, has_password: false },
      })
    }
    for (const proxy_url of ['http://proxy', 'https://[::1]:443', 'socks5://127.0.0.1:7890', 'socks5h://proxy:1080']) {
      const values = schema.parse({
        ...ssh,
        proxy_mode: 'manual',
        proxy_url,
        proxy_username: ' me ',
        proxy_password: ' a@/% ',
      })
      const connection = toEnvironmentConnection(values)
      assert(connection.kind === 'ssh' && connection.proxy)
      expect(connection.proxy).toEqual({
        mode: 'manual',
        url: proxy_url,
        username: 'me',
        password: ' a@/% ',
        has_password: false,
      })
      connection.proxy.has_password = true
      const form = environmentToFormValues(saved(connection))
      expect(form.proxy_password).toBe('')
      const edit = environmentFormSchema(connection)
      expect(toEnvironmentConnection(edit.parse(form))).toMatchObject({ proxy: { password: null } })
      for (const change of [{ proxy_url: 'http://other' }, { proxy_username: 'other' }, { host: 'other' }]) {
        expect(edit.safeParse({ ...form, ...change }).error?.issues[0].path).toEqual(['proxy_password'])
      }
    }
  })

  it('checks SSH proxy addresses and authentication limits', () => {
    const manual = { ...ssh, proxy_mode: 'manual', proxy_url: 'socks5://proxy:1080' }
    expect(schema.safeParse(manual).success).toBe(true)
    for (const proxy_url of [
      '',
      'socks4://proxy',
      'http://user@proxy',
      'https://proxy/path',
      'socks5://proxy:0',
      'http://proxy?x',
    ]) {
      expect(schema.safeParse({ ...manual, proxy_url }).error?.issues[0].path).toEqual(['proxy_url'])
    }
    for (const change of [
      { proxy_username: 'a:b' },
      { proxy_username: '中'.repeat(86) },
      { proxy_password: '' },
      { proxy_password: 'a\nb' },
      { proxy_password: '中'.repeat(86) },
    ]) {
      expect(schema.safeParse({ ...manual, proxy_username: 'me', proxy_password: 'ok', ...change }).success).toBe(false)
    }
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
      const edit = environmentToFormValues(saved(connection))
      expect(edit).toMatchObject({ password: '', passphrase: '', client_key_pem: '' })
      const next = toEnvironmentInput(environmentFormSchema(connection).parse(edit)).connection
      if (connection.kind === 'tcp_tls') expect(next).toMatchObject({ client_key_pem: null, client_cert_pem: cert })
      else {
        assert(connection.kind === 'ssh' && next.kind === 'ssh')
        if (connection.auth.type === 'key_file')
          expect(next.auth).toEqual({ type: 'key_file', key_path: '/id', passphrase: null, has_passphrase: false })
        else expect(next.auth).toEqual({ type: 'password', password: null })
      }
    }
  })

  it('requires fresh SSH and independent sudo credentials after any target change', () => {
    const connection = toEnvironmentConnection({
      ...ssh,
      auth_type: 'password',
      elevation_mode: 'sudo',
      reuse_ssh_password: false,
    })
    assert(connection.kind === 'ssh' && connection.elevation)
    connection.elevation.has_password = true
    const values = environmentToFormValues(saved(connection))
    const edit = environmentFormSchema(connection)
    expect(values).toMatchObject({ elevation_mode: 'sudo', reuse_ssh_password: false, sudo_password: '' })
    expect(
      toEnvironmentConnection(
        edit.parse({ ...values, name: 'Renamed', group_name: 'QA', port: '022', host: ' server.test ' })
      )
    ).toMatchObject({
      auth: { type: 'password', password: null },
      elevation: { mode: 'sudo', password: null },
    })
    for (const change of [
      { host: 'other.test' },
      { port: '2222' },
      { username: 'alice' },
      { proxy_jump: 'jump' },
      { docker_host_override: 'unix:///run/docker.sock' },
    ]) {
      const target = { ...values, ...change }
      const result = edit.safeParse(target)
      expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(['password', 'sudo_password'])
      const updated = edit.parse({ ...target, password: 'new login', sudo_password: ' new sudo ' })
      expect(toEnvironmentConnection(updated)).toMatchObject({
        auth: { password: 'new login' },
        elevation: { mode: 'sudo', reuse_ssh_password: false, password: ' new sudo ' },
      })
    }
    const moved = { ...values, host: 'other.test', password: 'new login' }
    expect(edit.safeParse({ ...moved, reuse_ssh_password: true }).success).toBe(true)
    expect(edit.safeParse({ ...moved, elevation_mode: 'none' }).success).toBe(true)
  })

  it('requires a previously stored passphrase only for the same key on a different target', () => {
    const connection = toEnvironmentConnection({ ...ssh, auth_type: 'key_file', key_path: '/id' })
    assert(connection.kind === 'ssh' && connection.auth.type === 'key_file')
    connection.auth.has_passphrase = true
    const values = environmentToFormValues(saved(connection))
    const edit = environmentFormSchema(connection)
    expect(edit.safeParse(values).success).toBe(true)
    const moved = { ...values, proxy_jump: 'gateway' }
    expect(edit.safeParse(moved).error?.issues[0].path).toEqual(['passphrase'])
    expect(edit.safeParse({ ...moved, passphrase: 'replacement' }).success).toBe(true)
    expect(edit.safeParse({ ...moved, key_path: '/different' }).success).toBe(true)
    expect(edit.safeParse({ ...moved, auth_type: 'agent' }).success).toBe(true)
    connection.auth.has_passphrase = false
    expect(edit.safeParse(moved).success).toBe(true)
  })

  it('only sends an independent sudo secret when active, preserving the login reuse setting on edit', () => {
    const login = { ...ssh, auth_type: 'password' as const, password: 'login', sudo_password: 'hidden' }
    const off = toEnvironmentConnection(login)
    expect(off).toMatchObject({
      elevation: { mode: 'none', reuse_ssh_password: false, password: null, has_password: false },
    })
    assert(off.kind === 'ssh')
    const old = environmentToFormValues(saved({ ...off, elevation: undefined }))
    expect(old).toMatchObject({ elevation_mode: 'none', reuse_ssh_password: true })
    const enabled = { ...login, elevation_mode: 'sudo' as const }
    const reuse = toEnvironmentConnection(enabled)
    expect(reuse).toMatchObject({ elevation: { mode: 'sudo', reuse_ssh_password: true, password: null } })
    expect(environmentToFormValues(saved(reuse))).toMatchObject({
      elevation_mode: 'sudo',
      reuse_ssh_password: true,
      password: '',
      sudo_password: '',
    })
    const separate = toEnvironmentConnection({ ...enabled, reuse_ssh_password: false })
    expect(separate).toMatchObject({ elevation: { mode: 'sudo', reuse_ssh_password: false, password: 'hidden' } })
    expect(environmentToFormValues(saved(separate)).sudo_password).toBe('')
    expect(toEnvironmentConnection({ ...ssh, elevation_mode: 'sudo' })).toMatchObject({
      elevation: { mode: 'sudo', reuse_ssh_password: false, password: null },
    })
  })

  it('matches local paths and normalized Docker endpoints and requires a new key when moving a TLS certificate', () => {
    const socket = toEnvironmentConnection(local)
    expect(isSameEnvironmentTarget(socket, { ...local, socket_path: ' /var/run/docker.sock ' })).toBe(true)
    expect(isSameEnvironmentTarget(socket, { ...local, socket_path: '/run/other.sock' })).toBe(false)
    const values = { ...tls, client_cert_pem: cert }
    const connection = toEnvironmentConnection(values)
    const edit = environmentFormSchema(connection)
    expect(edit.safeParse({ ...values, endpoint: 'https://docker.test:443/' }).success).toBe(true)
    const moved = { ...values, endpoint: 'https://docker.test:444' }
    expect(edit.safeParse(moved).error?.issues[0].path).toEqual(['client_key_pem'])
    expect(edit.safeParse({ ...moved, client_key_pem: key }).success).toBe(true)
    expect(edit.safeParse({ ...moved, client_cert_pem: '' }).success).toBe(true)
    expect(isSameEnvironmentTarget(connection, { ...tls, endpoint: 'tcp://docker.test:443' })).toBe(false)
    expect(
      isSameEnvironmentTarget(
        { kind: 'tcp_tls', endpoint: 'https://[::]', tls_verify: true },
        { ...tls, endpoint: 'https://[::1]:443' }
      )
    ).toBe(true)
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
