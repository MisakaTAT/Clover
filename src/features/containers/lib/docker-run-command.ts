import i18n from '@/app/i18n'
import {
  runContainerFormDefaultValues,
  runContainerFormSchema,
  type RunContainerFormValues,
} from '@/features/containers/model/run-container-schema'
import { splitEntry } from '@/features/containers/lib/container-workbench'
import { splitArguments } from '@/features/containers/lib/shell-arguments'

const shortOptions: Record<string, string> = {
  d: 'detach',
  i: 'interactive',
  t: 'tty',
  P: 'publish-all',
  p: 'publish',
  v: 'volume',
  e: 'env',
  l: 'label',
  u: 'user',
  w: 'workdir',
  h: 'hostname',
  m: 'memory',
  c: 'cpu-shares',
  a: 'attach',
}

const switches = new Map(
  Object.entries({
    detach: 'detach',
    'no-healthcheck': 'noHealthcheck',
    interactive: 'openStdin',
    tty: 'tty',
    'publish-all': 'publishAllPorts',
    rm: 'autoRemove',
    privileged: 'privileged',
    'read-only': 'readOnly',
    init: 'init',
    'oom-kill-disable': 'oomKillDisable',
  } as const)
)

const stringOptions = new Map(
  Object.entries({
    name: 'name',
    user: 'user',
    workdir: 'workingDir',
    hostname: 'hostname',
    domainname: 'domainname',
    'mac-address': 'macAddress',
    platform: 'platform',
    'health-interval': 'healthInterval',
    'health-timeout': 'healthTimeout',
    'health-retries': 'healthRetries',
    'health-start-period': 'healthStartPeriod',
    'health-start-interval': 'healthStartInterval',
    'log-driver': 'logDriver',
    ip: 'ipv4Address',
    ip6: 'ipv6Address',
    cpus: 'cpuQuotaCores',
    'cpu-period': 'cpuPeriodUs',
    'cpu-quota': 'cpuQuotaUs',
    'cpu-rt-period': 'cpuRealtimePeriodUs',
    'cpu-rt-runtime': 'cpuRealtimeRuntimeUs',
    'cpuset-cpus': 'cpusetCpus',
    'cpuset-mems': 'cpusetMems',
    'cpu-shares': 'cpuShares',
    'blkio-weight': 'blkioWeight',
    'memory-swappiness': 'memorySwappiness',
    'pids-limit': 'pidsLimit',
    'oom-score-adj': 'oomScoreAdj',
    'stop-signal': 'stopSignal',
    'stop-timeout': 'stopTimeout',
    isolation: 'isolation',
    gpus: 'gpus',
    'cgroup-parent': 'cgroupParent',
    runtime: 'runtime',
    pid: 'pidMode',
    ipc: 'ipcMode',
    userns: 'usernsMode',
    cgroupns: 'cgroupnsMode',
    'volume-driver': 'volumeDriver',
    uts: 'utsMode',
  } as const)
)

const listOptions = new Map(
  Object.entries({
    'network-alias': 'networkAliases',
    dns: 'dns',
    'dns-search': 'dnsSearch',
    'dns-option': 'dnsOptions',
    'add-host': 'extraHosts',
    'cap-add': 'capAdd',
    'cap-drop': 'capDrop',
    'security-opt': 'securityOpt',
    'group-add': 'groupAdd',
    link: 'links',
    'device-cgroup-rule': 'deviceCgroupRules',
    'volumes-from': 'volumesFrom',
    ulimit: 'ulimits',
  } as const)
)

function invalid(option: string): never {
  throw new Error(i18n.t('ui.run.invalidOption', { option: '--' + option }))
}

function parsePort(value: string): RunContainerFormValues['ports'][number] {
  const match = /^(?:(?:\[([^\]]+)\]|([^:]+)):)?(?:(\d*):)?(\d+)(?:\/(tcp|udp|sctp))?$/.exec(value)
  if (!match) invalid('publish')
  const [, ipv6, ip, host, container, protocol] = match
  if (host === undefined && ipv6) invalid('publish')
  const hostPort = host ?? ip
  if (hostPort && !/^\d+$/.test(hostPort)) invalid('publish')
  return {
    hostIp: host === undefined ? '' : (ipv6 ?? ip ?? ''),
    hostPort: hostPort ? Number(hostPort) : null,
    containerPort: Number(container),
    protocol: protocol === 'udp' || protocol === 'sctp' ? protocol : 'tcp',
  }
}

function memoryMb(value: string) {
  const match = /^(\d+(?:\.\d+)?)([bkmg]?)b?$/i.exec(value)
  if (!match) invalid('memory')
  const unit = match[2].toLowerCase()
  const mb = Number(match[1]) * (unit === 'g' ? 1024 : unit === 'm' ? 1 : unit === 'k' ? 1 / 1024 : 1 / 1048576)
  if (!Number.isInteger(mb)) invalid('memory')
  return String(mb)
}

// Stop parsing flags at IMAGE. Every subsequent word belongs to the container.
export function parseDockerRun(input: string): RunContainerFormValues {
  const words = splitArguments(input, true)
  let index = 0
  if (words[index++] !== 'docker') throw new Error(i18n.t('ui.run.expectedRun'))
  if (words[index] === 'container') index++
  if (words[index++] !== 'run') throw new Error(i18n.t('ui.run.expectedRun'))

  const form = structuredClone(runContainerFormDefaultValues)
  form.restartPolicy = 'no'
  let hasNetwork = false
  function apply(option: string, inline?: string) {
    const flag = switches.get(option)
    if (flag) {
      if (inline !== undefined && inline !== 'true' && inline !== 'false') invalid(option)
      const enabled = inline !== 'false'
      if (flag === 'detach') {
        if (!enabled) invalid(option)
        return
      }
      form[flag] = enabled
      if (flag === 'noHealthcheck' && enabled) form.healthCmd = ''
      return
    }
    const value = inline ?? words[index++]
    if (value === undefined || (!value && option !== 'entrypoint')) invalid(option)
    const field = stringOptions.get(option)
    if (field) {
      form[field] = value
      return
    }
    const list = listOptions.get(option)
    if (list) {
      form[list].push(value)
      return
    }
    switch (option) {
      case 'health-cmd':
        if (value.toLowerCase() === 'none') {
          form.noHealthcheck = true
          form.healthCmd = ''
        } else {
          form.noHealthcheck = false
          form.healthCmd = value
        }
        break
      case 'log-opt': {
        const entry = splitEntry(value)
        if (!entry.key.trim()) invalid(option)
        form.logOptions.push(entry)
        break
      }
      case 'net':
      case 'network':
        if (hasNetwork || value.includes('=')) invalid(option)
        hasNetwork = true
        form.network = value
        break
      case 'publish':
        form.ports.push(parsePort(value))
        break
      case 'expose':
        form.exposedPorts.push(value.includes('/') ? value : `${value}/tcp`)
        break
      case 'volume': {
        const parts = value.split(':')
        if (parts.length < 2 || !parts[1].startsWith('/')) invalid(option)
        if (parts.length > 3) invalid(option)
        const options = parts[2]?.split(',') ?? []
        if (options.includes('ro') && options.includes('rw')) invalid(option)
        form.volumes.push({
          hostPath: parts[0],
          containerPath: parts[1],
          readOnly: options.includes('ro'),
          options: options.filter((item) => item !== 'ro' && item !== 'rw').join(','),
        })
        break
      }
      case 'mount': {
        const values = Object.fromEntries(
          value.split(',').map((part) => {
            const [key, ...rest] = part.split('=')
            return [key, rest.join('=')]
          })
        )
        const target = values.target ?? values.destination ?? values.dst
        const source = values.source ?? values.src
        const type = values.type ?? 'volume'
        if (!target?.startsWith('/') || !['bind', 'volume', 'tmpfs'].includes(type)) invalid(option)
        const options: string[] = []
        const enabled = (value: string) => {
          if (!['', 'true', 'false', '1', '0'].includes(value)) invalid(option)
          return value !== 'false' && value !== '0'
        }
        for (const [key, item] of Object.entries(values)) {
          if (['type', 'source', 'src', 'target', 'destination', 'dst', 'readonly', 'ro'].includes(key)) continue
          if (type === 'tmpfs' && ['tmpfs-size', 'tmpfs-mode'].includes(key)) options.push(key.slice(6) + '=' + item)
          else if (type === 'bind' && ['bind-propagation', 'consistency'].includes(key)) options.push(item)
          else if (type === 'volume' && key === 'volume-nocopy') {
            if (enabled(item)) options.push('nocopy')
          } else invalid(option)
        }
        const readOnly = enabled(values.readonly ?? values.ro ?? 'false')
        if (type === 'tmpfs') {
          if (source) invalid(option)
          if (readOnly) options.push('ro')
          form.tmpfs.push({ key: target, value: options.join(',') })
        } else {
          if (!source || (type === 'bind') !== source.startsWith('/')) invalid(option)
          form.volumes.push({ hostPath: source, containerPath: target, readOnly, options: options.join(',') })
        }
        break
      }
      case 'tmpfs': {
        const [path, ...options] = value.split(':')
        if (!path.startsWith('/')) invalid(option)
        form.tmpfs.push({ key: path, value: options.join(':') })
        break
      }
      case 'env':
        if (!value.includes('=') || !splitEntry(value).key.trim()) invalid(option)
        form.envEntries.push(splitEntry(value))
        break
      case 'label':
        if (!splitEntry(value).key.trim()) invalid(option)
        form.labelEntries.push(splitEntry(value))
        break
      case 'entrypoint':
        form.entrypointMode = 'args'
        form.entrypointArgs = [{ value }, ...form.entrypointArgs]
        break
      case 'restart': {
        const [policy, retry, ...rest] = value.split(':')
        if (policy !== 'always' && policy !== 'unless-stopped' && policy !== 'no' && policy !== 'on-failure')
          invalid(option)
        if (rest.length || (retry !== undefined && (!retry || policy !== 'on-failure'))) invalid(option)
        form.restartPolicy = policy
        form.restartMaxRetry = retry ?? '0'
        break
      }
      case 'pull':
        if (value !== 'missing' && value !== 'never' && value !== 'always') invalid(option)
        form.pullPolicy = value
        break
      case 'memory':
        form.memoryMb = memoryMb(value)
        break
      case 'memory-reservation':
        form.memoryReservationMb = memoryMb(value)
        break
      case 'memory-swap':
        form.memorySwapMb = value === '-1' ? value : memoryMb(value)
        break
      case 'shm-size':
        form.shmSizeMb = memoryMb(value)
        break
      case 'sysctl': {
        const entry = splitEntry(value)
        if (!entry.key.trim()) invalid(option)
        form.sysctls.push(entry)
        break
      }
      case 'attach':
        if (!['stdin', 'stdout', 'stderr'].includes(value)) invalid(option)
        form.attach.push(value)
        break
      case 'device': {
        const [hostPath, target, mode, ...rest] = value.split(':')
        const shorthand = target && /^[rwm]+$/.test(target) && !mode
        const containerPath = shorthand ? hostPath : (target ?? hostPath)
        const permissions = shorthand ? target : (mode ?? 'rwm')
        if (
          rest.length ||
          !hostPath ||
          !containerPath ||
          !containerPath.startsWith('/') ||
          !/^[rwm]+$/.test(permissions)
        )
          invalid(option)
        form.devices.push({ hostPath, containerPath, permissions })
        break
      }
      case 'storage-opt': {
        const entry = splitEntry(value)
        if (!entry.key.trim()) invalid(option)
        form.storageOpt.push(entry)
        break
      }
      default:
        throw new Error(i18n.t('ui.run.unsupportedOption', { option: '--' + option }))
    }
  }

  while (words[index]?.startsWith('-')) {
    const arg = words[index++]
    if (arg === '--') break
    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=')
      if (equals < 0) apply(arg.slice(2))
      else apply(arg.slice(2, equals), arg.slice(equals + 1))
    } else {
      if (arg === '-') invalid('image')
      for (let i = 1; i < arg.length; i++) {
        const option = shortOptions[arg[i]]
        if (!option) throw new Error(i18n.t('ui.run.unsupportedOption', { option: '-' + arg[i] }))
        if (arg[i + 1] === '=' || !switches.has(option)) {
          apply(option, i + 1 < arg.length ? arg.slice(i + 1).replace(/^=/, '') : undefined)
          break
        }
        apply(option)
      }
    }
  }
  form.image = words[index++] ?? ''
  if (index < words.length) {
    form.commandMode = 'args'
    form.commandArgs = words.slice(index).map((value) => ({ value }))
  }
  const result = runContainerFormSchema.safeParse(form)
  if (!result.success) throw new Error(result.error.issues[0].message)
  return result.data
}
