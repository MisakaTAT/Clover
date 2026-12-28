import type { FieldPathValue } from 'react-hook-form'
import { Globe, KeyRound, Monitor, Network, Server, ShieldCheck, Tags, Terminal } from 'lucide-react'
import type { EnvironmentFormValues } from '@/features/environments/model/environment-schema'

export const connectionTypes = [
  ['local', Monitor, 'ui.env.localDocker'],
  ['ssh', Terminal, 'ui.env.sshRemote'],
  ['tcp_tls', Network, 'ui.env.tcpTls'],
] as const

export const authMethods = [
  ['password', 'ui.environmentDialog.authPassword'],
  ['key_file', 'ui.env.keyFile'],
  ['agent', 'ui.env.agent'],
] as const

export const proxyModes = [
  ['direct', 'ui.env.proxyDirect'],
  ['app_settings', 'ui.env.proxyAppSettings'],
  ['manual', 'ui.env.proxyManual'],
] as const

export const environmentFormGroups = {
  connection: {
    title: 'ui.environmentDialog.connection',
    fields: ['name', 'socket_path', 'host', 'port', 'username', 'password', 'key_path', 'passphrase', 'endpoint'],
  },
  docker: {
    title: 'ui.environmentDialog.dockerAccess',
    fields: ['sudo_password', 'docker_host_override'],
  },
  network: {
    title: 'ui.environmentDialog.network',
    fields: ['proxy_url', 'proxy_username', 'proxy_password', 'proxy_jump'],
  },
  certificates: {
    title: 'ui.environmentDialog.certificates',
    fields: ['ca_cert_pem', 'client_cert_pem', 'client_key_pem'],
  },
  organization: {
    title: 'ui.environmentDialog.organization',
    fields: ['group_name', 'tags'],
  },
} as const

export type EnvironmentGroup = keyof typeof environmentFormGroups

export const environmentFormNavigation = {
  local: [
    ['connection', Monitor],
    ['organization', Tags],
  ],
  ssh: [
    ['connection', Server],
    ['docker', KeyRound],
    ['network', Globe],
    ['organization', Tags],
  ],
  tcp_tls: [
    ['connection', Network],
    ['certificates', ShieldCheck],
    ['organization', Tags],
  ],
} as const

export type EnvironmentFieldSetter = <K extends keyof EnvironmentFormValues>(
  key: K,
  value: FieldPathValue<EnvironmentFormValues, K>
) => void
