import type { RunContainer } from '@/types/app-bindings'
import type { RunContainerFormValues } from '@/features/containers/model/run-container-schema'
import { splitArguments } from '@/features/containers/lib/shell-arguments'

type Pair = RunContainerFormValues['envEntries'][number]
function trimList(values: string[]) {
  return values.map((value) => value.trim()).filter(Boolean)
}
function pairRecord(entries: Pair[]) {
  return Object.fromEntries(entries.map(({ key, value }) => [key.trim(), value.trim()] as const).filter(([key]) => key))
}
function pairStrings(entries: Pair[]) {
  return entries
    .map(({ key, value }) => ({ key: key.trim(), value }))
    .filter(({ key, value }) => key || value)
    .map(({ key, value }) => key + '=' + value)
}
export function buildRunParamsFromForm(args: RunContainerFormValues): RunContainer {
  const command =
    args.commandMode === 'raw' ? splitArguments(args.commandText) : args.commandArgs.map(({ value }) => value)
  const entrypoint =
    args.entrypointMode === 'raw' ? splitArguments(args.entrypointText) : args.entrypointArgs.map(({ value }) => value)
  return {
    image: args.image.trim(),
    platform: args.platform.trim(),
    health_cmd: args.healthCmd.trim(),
    health_interval: args.healthInterval.trim(),
    health_timeout: args.healthTimeout.trim(),
    health_retries: !args.noHealthcheck && args.healthRetries ? Number(args.healthRetries) : null,
    health_start_period: args.healthStartPeriod.trim(),
    health_start_interval: args.healthStartInterval.trim(),
    no_healthcheck: args.noHealthcheck,
    log_driver: args.logDriver.trim(),
    log_options: pairRecord(args.logOptions),
    name: args.name.trim() || null,
    user: args.user.trim(),
    working_dir: args.workingDir.trim(),
    hostname: args.hostname.trim(),
    domainname: args.domainname.trim(),
    mac_address: args.macAddress.trim(),
    stop_signal: args.stopSignal.trim(),
    stop_timeout: args.stopTimeout ? Number(args.stopTimeout) : null,
    read_only: args.readOnly,
    init: args.init,
    pids_limit: args.pidsLimit ? Number(args.pidsLimit) : null,
    oom_kill_disable: args.oomKillDisable,
    memory_reservation_mb: Number(args.memoryReservationMb),
    memory_swap_mb: args.memorySwapMb ? Number(args.memorySwapMb) : null,
    memory_swappiness: args.memorySwappiness ? Number(args.memorySwappiness) : null,
    cpu_period_us: args.cpuPeriodUs ? Number(args.cpuPeriodUs) : null,
    cpu_quota_us: args.cpuQuotaUs ? Number(args.cpuQuotaUs) : null,
    cpu_realtime_period_us: args.cpuRealtimePeriodUs ? Number(args.cpuRealtimePeriodUs) : null,
    cpu_realtime_runtime_us: args.cpuRealtimeRuntimeUs ? Number(args.cpuRealtimeRuntimeUs) : null,
    cpuset_cpus: args.cpusetCpus.trim(),
    cpuset_mems: args.cpusetMems.trim(),
    blkio_weight: args.blkioWeight ? Number(args.blkioWeight) : null,
    device_cgroup_rules: trimList(args.deviceCgroupRules),
    oom_score_adj: args.oomScoreAdj ? Number(args.oomScoreAdj) : null,
    shm_size_mb: Number(args.shmSizeMb),
    cap_add: trimList(args.capAdd),
    cap_drop: trimList(args.capDrop),
    security_opt: trimList(args.securityOpt),
    dns: trimList(args.dns),
    dns_search: trimList(args.dnsSearch),
    dns_options: trimList(args.dnsOptions),
    extra_hosts: trimList(args.extraHosts),
    sysctls: pairRecord(args.sysctls),
    cgroup_parent: args.cgroupParent.trim(),
    runtime: args.runtime.trim(),
    pid_mode: args.pidMode.trim(),
    ipc_mode: args.ipcMode.trim(),
    userns_mode: args.usernsMode.trim(),
    cgroupns_mode: args.cgroupnsMode.trim(),
    group_add: trimList(args.groupAdd),
    links: trimList(args.links),
    devices: args.devices.map((device) => ({
      host_path: device.hostPath.trim(),
      container_path: device.containerPath.trim() || device.hostPath.trim(),
      permissions: device.permissions.trim() || 'rwm',
    })),
    gpus: args.gpus.trim(),
    attach: trimList(args.attach),

    isolation: args.isolation.trim(),

    storage_opt: pairRecord(args.storageOpt),
    volume_driver: args.volumeDriver.trim(),
    volumes_from: trimList(args.volumesFrom),
    ulimits: trimList(args.ulimits),
    uts_mode: args.utsMode.trim(),
    env: pairStrings(args.envEntries),
    ports: args.ports.map((p) => ({
      container_port: p.containerPort,
      host_ip: p.hostIp.trim(),
      host_port: p.hostPort || null,
      protocol: p.protocol,
    })),
    volumes: args.volumes.map((v) => ({
      host_path: v.hostPath.trim(),
      container_path: v.containerPath.trim(),
      read_only: v.readOnly,
      options: v.options.trim(),
    })),
    restart_policy: args.restartPolicy,
    restart_max_retry: args.restartPolicy === 'on-failure' ? Number(args.restartMaxRetry) : null,
    publish_all_ports: args.publishAllPorts,
    network: args.network.trim() || 'bridge',
    network_aliases: trimList(args.networkAliases),
    exposed_ports: trimList(args.exposedPorts).map((v) => (v.includes('/') ? v : v + '/tcp')),
    tmpfs: pairRecord(args.tmpfs),
    ipv4_address: args.ipv4Address.trim(),
    ipv6_address: args.ipv6Address.trim(),
    command,
    entrypoint,
    labels: pairStrings(args.labelEntries),
    auto_remove: args.autoRemove,
    privileged: args.privileged,
    tty: args.tty,
    open_stdin: args.openStdin,
    cpu_shares: Number(args.cpuShares),
    cpu_quota_cores: Number(args.cpuQuotaCores),
    memory_mb: Number(args.memoryMb),
  }
}
