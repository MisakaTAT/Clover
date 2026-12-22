import type { RunContainer } from '@/types/app-bindings'
import {
  runContainerFormDefaultValues,
  type RunContainerFormValues,
} from '@/features/containers/model/run-container-schema'

export function splitEntry(entry: string) {
  const at = entry.indexOf('=')
  return at < 0 ? { key: entry, value: '' } : { key: entry.slice(0, at), value: entry.slice(at + 1) }
}

export const isSensitive = (key: string) => /key|secret|token|pass(word|wd)?|credential/i.test(key)

export function selectedContainers<T extends { id: string }>(rows: T[], ids: Set<string>) {
  return rows.filter((row) => ids.has(row.id))
}

export function runFormFromSpec(spec: RunContainer, duplicate: boolean): RunContainerFormValues {
  const restart = spec.restart_policy
  return {
    ...runContainerFormDefaultValues,
    image: spec.image,
    imageManualInput: true,
    name: (spec.name ?? '') + (duplicate ? '-copy' : ''),
    envEntries: (spec.env ?? []).map(splitEntry),
    labelEntries: (spec.labels ?? []).map(splitEntry),
    commandMode: 'args',
    commandArgs: (spec.command ?? []).map((value) => ({ value })),
    entrypointMode: 'args',
    entrypointArgs: (spec.entrypoint ?? []).map((value) => ({ value })),
    ports: (spec.ports ?? []).map((p) => ({
      hostIp: p.host_ip,
      hostPort: p.host_port,
      containerPort: p.container_port,
      protocol: p.protocol === 'udp' || p.protocol === 'sctp' ? p.protocol : 'tcp',
    })),
    volumes: (spec.volumes ?? []).map((v) => ({
      hostPath: v.host_path,
      containerPath: v.container_path,
      readOnly: !!v.read_only,
    })),
    restartPolicy: restart === 'unless-stopped' || restart === 'always' || restart === 'on-failure' ? restart : 'no',
    restartMaxRetry: String(spec.restart_max_retry ?? 0),
    network: spec.network || 'bridge',
    ipv4Address: spec.ipv4_address ?? '',
    ipv6Address: spec.ipv6_address ?? '',
    publishAllPorts: !!spec.publish_all_ports,
    autoRemove: !!spec.auto_remove,
    privileged: !!spec.privileged,
    tty: !!spec.tty,
    openStdin: !!spec.open_stdin,
    cpuShares: String(spec.cpu_shares || ''),
    cpuQuotaCores: String(spec.cpu_quota_cores || ''),
    memoryMb: String(spec.memory_mb || ''),
  }
}
