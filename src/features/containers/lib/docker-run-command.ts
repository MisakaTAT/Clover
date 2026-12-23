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
const switches = new Set([
  'detach',
  'interactive',
  'tty',
  'publish-all',
  'rm',
  'privileged',
  'read-only',
  'init',
  'oom-kill-disable',
  'no-healthcheck',
])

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
    if (switches.has(option)) {
      if (inline !== undefined && inline !== 'true' && inline !== 'false') invalid(option)
      const enabled = inline !== 'false'
      switch (option) {
        case 'detach':
          if (!enabled) invalid(option)
          return
        case 'interactive':
          form.openStdin = enabled
          return
        case 'tty':
          form.tty = enabled
          return
        case 'publish-all':
          form.publishAllPorts = enabled
          return
        case 'rm':
          form.autoRemove = enabled
          return
        case 'privileged':
          form.privileged = enabled
          return
        case 'read-only':
          form.readOnly = enabled
          return
        case 'init':
          form.init = enabled
          return
        case 'oom-kill-disable':
          form.oomKillDisable = enabled
          return
        case 'no-healthcheck':
          form.noHealthcheck = enabled
          if (enabled) form.healthCmd = ''
          return
      }
    }
    const value = inline ?? words[index++]
    if (value === undefined || (!value && option !== 'entrypoint')) invalid(option)
    switch (option) {
      case 'name':
        form.name = value
        break
      case 'user':
        form.user = value
        break
      case 'workdir':
        form.workingDir = value
        break
      case 'hostname':
        form.hostname = value
        break
      case 'domainname':
        form.domainname = value
        break
      case 'mac-address':
        form.macAddress = value
        break
      case 'platform':
        form.platform = value
        break
      case 'health-cmd':
        if (value.toLowerCase() === 'none') {
          form.noHealthcheck = true
          form.healthCmd = ''
        } else {
          form.noHealthcheck = false
          form.healthCmd = value
        }
        break
      case 'health-interval':
        form.healthInterval = value
        break
      case 'health-timeout':
        form.healthTimeout = value
        break
      case 'health-retries':
        form.healthRetries = value
        break
      case 'health-start-period':
        form.healthStartPeriod = value
        break
      case 'health-start-interval':
        form.healthStartInterval = value
        break
      case 'log-driver':
        form.logDriver = value
        break
      case 'log-opt': {
        const entry = splitEntry(value)
        if (!entry.key.trim()) invalid(option)
        form.logOptions.push(entry)
        break
      }
      case 'ip':
        form.ipv4Address = value
        break
      case 'ip6':
        form.ipv6Address = value
        break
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
      case 'network-alias':
        form.networkAliases.push(value)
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
      case 'cpus':
        form.cpuQuotaCores = value
        break
      case 'cpu-period':
        form.cpuPeriodUs = value
        break
      case 'cpu-quota':
        form.cpuQuotaUs = value
        break
      case 'cpu-rt-period':
        form.cpuRealtimePeriodUs = value
        break
      case 'cpu-rt-runtime':
        form.cpuRealtimeRuntimeUs = value
        break
      case 'cpuset-cpus':
        form.cpusetCpus = value
        break
      case 'cpuset-mems':
        form.cpusetMems = value
        break
      case 'cpu-shares':
        form.cpuShares = value
        break
      case 'blkio-weight':
        form.blkioWeight = value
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
      case 'memory-swappiness':
        form.memorySwappiness = value
        break
      case 'pids-limit':
        form.pidsLimit = value
        break
      case 'oom-score-adj':
        form.oomScoreAdj = value
        break
      case 'shm-size':
        form.shmSizeMb = memoryMb(value)
        break
      case 'dns':
        form.dns.push(value)
        break
      case 'dns-search':
        form.dnsSearch.push(value)
        break
      case 'dns-option':
        form.dnsOptions.push(value)
        break
      case 'add-host':
        form.extraHosts.push(value)
        break
      case 'sysctl': {
        const entry = splitEntry(value)
        if (!entry.key.trim()) invalid(option)
        form.sysctls.push(entry)
        break
      }
      case 'cap-add':
        form.capAdd.push(value)
        break
      case 'cap-drop':
        form.capDrop.push(value)
        break
      case 'security-opt':
        form.securityOpt.push(value)
        break
      case 'stop-signal':
        form.stopSignal = value
        break
      case 'stop-timeout':
        form.stopTimeout = value
        break
      case 'attach':
        if (!['stdin', 'stdout', 'stderr'].includes(value)) invalid(option)
        form.attach.push(value)
        break
      case 'isolation':
        form.isolation = value
        break
      case 'gpus':
        form.gpus = value
        break
      case 'cgroup-parent':
        form.cgroupParent = value
        break
      case 'runtime':
        form.runtime = value
        break
      case 'pid':
        form.pidMode = value
        break
      case 'ipc':
        form.ipcMode = value
        break
      case 'userns':
        form.usernsMode = value
        break
      case 'cgroupns':
        form.cgroupnsMode = value
        break
      case 'group-add':
        form.groupAdd.push(value)
        break
      case 'link':
        form.links.push(value)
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
      case 'device-cgroup-rule':
        form.deviceCgroupRules.push(value)
        break
      case 'storage-opt': {
        const entry = splitEntry(value)
        if (!entry.key.trim()) invalid(option)
        form.storageOpt.push(entry)
        break
      }
      case 'volume-driver':
        form.volumeDriver = value
        break
      case 'volumes-from':
        form.volumesFrom.push(value)
        break
      case 'ulimit':
        form.ulimits.push(value)
        break
      case 'uts':
        form.utsMode = value
        break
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
