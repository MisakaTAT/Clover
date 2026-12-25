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
    platform: spec.platform ?? '',
    healthCmd: spec.health_cmd ?? '',
    healthInterval: spec.health_interval ?? '',
    healthTimeout: spec.health_timeout ?? '',
    healthRetries: spec.health_retries == null ? '' : String(spec.health_retries),
    healthStartPeriod: spec.health_start_period ?? '',
    healthStartInterval: spec.health_start_interval ?? '',
    noHealthcheck: !!spec.no_healthcheck,
    logDriver: spec.log_driver ?? '',
    logOptions: Object.entries(spec.log_options ?? {}).map(([key, value]) => ({ key, value })),
    user: spec.user ?? '',
    workingDir: spec.working_dir ?? '',
    hostname: spec.hostname ?? '',
    domainname: spec.domainname ?? '',
    macAddress: spec.mac_address ?? '',
    stopSignal: spec.stop_signal ?? '',
    stopTimeout: spec.stop_timeout == null ? '' : String(spec.stop_timeout),
    readOnly: !!spec.read_only,
    init: !!spec.init,
    pidsLimit: spec.pids_limit == null ? '' : String(spec.pids_limit),
    oomKillDisable: !!spec.oom_kill_disable,
    memoryReservationMb: String(spec.memory_reservation_mb || ''),
    memorySwapMb: spec.memory_swap_mb == null ? '' : String(spec.memory_swap_mb),
    memorySwappiness: spec.memory_swappiness == null ? '' : String(spec.memory_swappiness),
    cpuPeriodUs: spec.cpu_period_us == null ? '' : String(spec.cpu_period_us),
    cpuQuotaUs: spec.cpu_quota_us == null ? '' : String(spec.cpu_quota_us),
    cpuRealtimePeriodUs: spec.cpu_realtime_period_us == null ? '' : String(spec.cpu_realtime_period_us),
    cpuRealtimeRuntimeUs: spec.cpu_realtime_runtime_us == null ? '' : String(spec.cpu_realtime_runtime_us),
    cpusetCpus: spec.cpuset_cpus ?? '',
    cpusetMems: spec.cpuset_mems ?? '',
    blkioWeight: spec.blkio_weight == null ? '' : String(spec.blkio_weight),
    deviceCgroupRules: spec.device_cgroup_rules ?? [],
    oomScoreAdj: spec.oom_score_adj == null ? '' : String(spec.oom_score_adj),
    shmSizeMb: String(spec.shm_size_mb || ''),
    capAdd: spec.cap_add ?? [],
    capDrop: spec.cap_drop ?? [],
    securityOpt: spec.security_opt ?? [],
    dns: spec.dns ?? [],
    dnsSearch: spec.dns_search ?? [],
    dnsOptions: spec.dns_options ?? [],
    extraHosts: spec.extra_hosts ?? [],
    sysctls: Object.entries(spec.sysctls ?? {}).map(([key, value]) => ({ key, value })),
    cgroupParent: spec.cgroup_parent ?? '',
    runtime: spec.runtime ?? '',
    pidMode: spec.pid_mode ?? '',
    ipcMode: spec.ipc_mode ?? '',
    usernsMode: spec.userns_mode ?? '',
    cgroupnsMode: spec.cgroupns_mode ?? '',
    groupAdd: spec.group_add ?? [],
    links: spec.links ?? [],
    devices: (spec.devices ?? []).map((device) => ({
      hostPath: device.host_path,
      containerPath: device.container_path,
      permissions: device.permissions ?? 'rwm',
    })),
    gpus: spec.gpus ?? '',
    attach: spec.attach ?? [],

    isolation: spec.isolation ?? '',

    storageOpt: Object.entries(spec.storage_opt ?? {}).map(([key, value]) => ({ key, value })),
    volumeDriver: spec.volume_driver ?? '',
    volumesFrom: spec.volumes_from ?? [],
    ulimits: spec.ulimits ?? [],
    utsMode: spec.uts_mode ?? '',
    name: (spec.name ?? '') + (duplicate ? '-copy' : ''),
    envEntries: (spec.env ?? []).map(splitEntry),
    labelEntries: (spec.labels ?? []).map(splitEntry),
    commandMode: 'args',
    commandArgs: (spec.command ?? []).map((value) => ({ value })),
    entrypointMode: 'args',
    entrypointArgs: (spec.entrypoint ?? []).map((value) => ({ value })),
    ports: (spec.ports ?? []).map((p) => ({
      hostIp: p.host_ip ?? '',
      hostPort: p.host_port ?? null,
      containerPort: p.container_port,
      protocol: p.protocol === 'udp' || p.protocol === 'sctp' ? p.protocol : 'tcp',
    })),
    volumes: (spec.volumes ?? []).map((v) => ({
      hostPath: v.host_path,
      containerPath: v.container_path,
      readOnly: v.read_only ?? false,
      options: v.options ?? '',
    })),
    restartPolicy: restart === 'unless-stopped' || restart === 'always' || restart === 'on-failure' ? restart : 'no',
    restartMaxRetry: String(spec.restart_max_retry ?? 0),
    network: spec.network || 'bridge',
    networkAliases: spec.network_aliases ?? [],
    exposedPorts: spec.exposed_ports ?? [],
    tmpfs: Object.entries(spec.tmpfs ?? {}).map(([key, value]) => ({ key, value })),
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
