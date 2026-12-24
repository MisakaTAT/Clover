import i18n from '@/app/i18n'
import { z } from 'zod'
import { splitArguments } from '@/features/containers/lib/shell-arguments'

const keyValueRowSchema = z.object({
  key: z.string(),
  value: z.string(),
})

const argRowSchema = z.object({
  value: z.string(),
})

const portRowSchema = z.object({
  containerPort: z.number(),
  hostPort: z.number().nullable(),
  hostIp: z.string().optional(),
  protocol: z.enum(['tcp', 'udp', 'sctp']),
})

const volumeRowSchema = z.object({
  hostPath: z.string(),
  containerPath: z.string(),
  readOnly: z.boolean(),
  options: z.string().optional(),
})

export const runContainerSections = {
  basic: {
    image: z.string(),
    name: z.string(),
    pullPolicy: z.enum(['missing', 'always', 'never']),
    platform: z.string(),
    network: z.string(),
    ipv4Address: z.string(),
    ipv6Address: z.string(),
    ports: z.array(portRowSchema),
    publishAllPorts: z.boolean(),
    volumes: z.array(volumeRowSchema),
    restartPolicy: z.enum(['no', 'always', 'unless-stopped', 'on-failure']),
    restartMaxRetry: z.string(),
    autoRemove: z.boolean(),
  },
  env: {
    envEntries: z.array(keyValueRowSchema),
    labelEntries: z.array(keyValueRowSchema),
    commandMode: z.enum(['raw', 'args']),
    commandText: z.string(),
    commandArgs: z.array(argRowSchema),
    entrypointMode: z.enum(['raw', 'args']),
    entrypointText: z.string(),
    entrypointArgs: z.array(argRowSchema),
    user: z.string(),
    workingDir: z.string(),
    hostname: z.string(),
    tty: z.boolean(),
    openStdin: z.boolean(),
    init: z.boolean(),
    stopSignal: z.string(),
    stopTimeout: z.string(),
    attach: z.array(z.string()),
  },
  networkStorage: {
    networkAliases: z.array(z.string()),
    domainname: z.string(),
    macAddress: z.string(),
    dns: z.array(z.string()),
    dnsOptions: z.array(z.string()),
    dnsSearch: z.array(z.string()),
    links: z.array(z.string()),
    extraHosts: z.array(z.string()),
    exposedPorts: z.array(z.string()),
    volumeDriver: z.string(),
    volumesFrom: z.array(z.string()),
    tmpfs: z.array(keyValueRowSchema),
    storageOpt: z.array(keyValueRowSchema),
  },
  resources: {
    cpuShares: z.string(),
    cpuQuotaCores: z.string(),
    cpuPeriodUs: z.string(),
    cpuQuotaUs: z.string(),
    cpuRealtimePeriodUs: z.string(),
    cpuRealtimeRuntimeUs: z.string(),
    cpusetCpus: z.string(),
    cpusetMems: z.string(),
    memoryMb: z.string(),
    memoryReservationMb: z.string(),
    memorySwapMb: z.string(),
    memorySwappiness: z.string(),
    shmSizeMb: z.string(),
    pidsLimit: z.string(),
    blkioWeight: z.string(),
    oomKillDisable: z.boolean(),
    oomScoreAdj: z.string(),
    ulimits: z.array(z.string()),
    gpus: z.string(),
    devices: z.array(
      z.object({
        hostPath: z.string(),
        containerPath: z.string(),
        permissions: z.string(),
      })
    ),
    deviceCgroupRules: z.array(z.string()),
  },
  runtime: {
    privileged: z.boolean(),
    readOnly: z.boolean(),
    capAdd: z.array(z.string()),
    capDrop: z.array(z.string()),
    securityOpt: z.array(z.string()),
    sysctls: z.array(keyValueRowSchema),
    groupAdd: z.array(z.string()),
    cgroupParent: z.string(),
    runtime: z.string(),
    isolation: z.string(),
    pidMode: z.string(),
    ipcMode: z.string(),
    usernsMode: z.string(),
    cgroupnsMode: z.string(),
    utsMode: z.string(),
  },
  health: {
    healthCmd: z.string(),
    healthInterval: z.string(),
    healthTimeout: z.string(),
    healthRetries: z.string(),
    healthStartPeriod: z.string(),
    healthStartInterval: z.string(),
    noHealthcheck: z.boolean(),
    logDriver: z.string(),
    logOptions: z.array(keyValueRowSchema),
  },
}

const runContainerFormBaseSchema = z.object({
  ...runContainerSections.basic,
  ...runContainerSections.env,
  ...runContainerSections.networkStorage,
  ...runContainerSections.resources,
  ...runContainerSections.runtime,
  ...runContainerSections.health,
})

export type RunContainerFormValues = z.infer<typeof runContainerFormBaseSchema>

export function isCustomNetwork(network: string) {
  return !!network && !['bridge', 'host', 'none', 'default'].includes(network) && !network.startsWith('container:')
}

const uint = (text: string) => /^\d*$/.test(text) && Number(text) <= 0xffffffff
const port = (n: number) => Number.isInteger(n) && n >= 1 && n <= 65535
const ipv4 = z.ipv4()
const ipv6 = z.ipv6()

function validGpuRequest(value: string) {
  const keys = new Set<string>()
  for (const part of value.split(/,(?=[\w-]+=)/)) {
    const pos = part.indexOf('=')
    const key = pos < 0 ? 'count' : part.slice(0, pos)
    const item = part.slice(pos + 1)
    if (keys.has(key) || !['driver', 'count', 'device', 'capabilities'].includes(key)) return false
    if (key === 'count' ? !/^(all|[1-9]\d*)$/.test(item) : !/^[\w.:-]+(?:[,;][\w.:-]+)*$/.test(item)) return false
    keys.add(key)
  }
  return !(keys.has('device') && keys.has('count'))
}

export const runContainerFormSchema = runContainerFormBaseSchema.superRefine((data, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message })
  const image = data.image.trim()
  if (!image) issue(['image'], i18n.t('ui.validation.imageRequired'))
  else if (/\s|^-/.test(image)) issue(['image'], i18n.t('ui.run.invalidImage'))
  const name = data.name.trim()
  if (name.length > 255) issue(['name'], i18n.t('ui.validation.nameTooLong'))
  else if (name && !/^[a-zA-Z0-9][\w.-]*$/.test(name)) issue(['name'], i18n.t('ui.validation.nameCharset'))

  const seen = new Set<string>()
  data.ports.forEach(({ containerPort, hostPort, protocol, hostIp }, i) => {
    const ip = hostIp?.trim()
    if (ip && !ipv4.safeParse(ip).success && !ipv6.safeParse(ip).success)
      issue(['ports', i, 'hostIp'], i18n.t('ui.run.invalidHostIp'))
    if (!port(containerPort)) issue(['ports', i, 'containerPort'], i18n.t('ui.validation.containerPortRange'))
    if (!hostPort) return
    const key = (ip ?? '') + ':' + hostPort + '/' + protocol
    if (!port(hostPort)) issue(['ports', i, 'hostPort'], i18n.t('ui.validation.hostPortRange'))
    else if (seen.has(key))
      issue(['ports', i, 'hostPort'], i18n.t('ui.validation.hostPortDuplicate', { port: String(hostPort), protocol }))
    seen.add(key)
  })
  const invalid = (option: string) => i18n.t('ui.run.invalidOption', { option: '--' + option })
  data.volumes.forEach(({ hostPath, containerPath, options }, i) => {
    if (
      options &&
      options
        .split(',')
        .some((item) => !/^(?:[zZ]|nocopy|cached|delegated|consistent|r?(?:private|shared|slave))$/.test(item.trim()))
    )
      issue(['volumes', i, 'options'], invalid('volume'))
    if (!hostPath.trim()) issue(['volumes', i, 'hostPath'], i18n.t('ui.validation.volumeHostPath'))
    if (!containerPath.trim().startsWith('/'))
      issue(['volumes', i, 'containerPath'], i18n.t('ui.validation.volumeContainerPath'))
  })
  for (const section of ['envEntries', 'labelEntries', 'tmpfs', 'sysctls', 'storageOpt', 'logOptions'] as const) {
    const keys = new Set<string>()
    data[section].forEach(({ key, value }, i) => {
      if (section === 'tmpfs' && key.trim() && !key.trim().startsWith('/')) issue([section, i, 'key'], invalid('tmpfs'))
      if (key.trim() && keys.has(key.trim())) issue([section, i, 'key'], i18n.t('ui.run.duplicateKey'))
      keys.add(key.trim())
      if ((!key.trim() && value) || key.includes('=')) issue([section, i, 'key'], i18n.t('ui.run.invalidKey'))
    })
  }
  for (const field of ['command', 'entrypoint'] as const) {
    if (data[field === 'command' ? 'commandMode' : 'entrypointMode'] !== 'raw') continue
    const key = field === 'command' ? 'commandText' : 'entrypointText'
    try {
      splitArguments(data[key])
    } catch {
      issue([key], i18n.t('ui.run.invalidQuotes'))
    }
  }
  data.devices.forEach(({ hostPath, containerPath, permissions }, i) => {
    if (!hostPath.trim().startsWith('/')) issue(['devices', i, 'hostPath'], invalid('device'))
    if (containerPath && !containerPath.trim().startsWith('/'))
      issue(['devices', i, 'containerPath'], invalid('device'))
    if (permissions && !/^[rwm]+$/.test(permissions)) issue(['devices', i, 'permissions'], invalid('device'))
  })
  const ranges = [
    ['memoryReservationMb', 'memory-reservation', 0, 0xffffffff],
    ['memorySwapMb', 'memory-swap', -1, 0x7fffffff],
    ['memorySwappiness', 'memory-swappiness', 0, 100],
    ['shmSizeMb', 'shm-size', 0, 0xffffffff],
    ['cpuPeriodUs', 'cpu-period', 0, 0xffffffff],
    ['cpuQuotaUs', 'cpu-quota', -1, 0x7fffffff],
    ['cpuRealtimePeriodUs', 'cpu-rt-period', 0, 0xffffffff],
    ['cpuRealtimeRuntimeUs', 'cpu-rt-runtime', -1, 0x7fffffff],
    ['pidsLimit', 'pids-limit', -1, 0x7fffffff],
    ['oomScoreAdj', 'oom-score-adj', -1000, 1000],
    ['stopTimeout', 'stop-timeout', -1, 0x7fffffff],
    ['blkioWeight', 'blkio-weight', 0, 1000],
  ] as const
  for (const [field, option, min, max] of ranges) {
    const value = data[field]
    if (
      value &&
      (!/^-?\d+$/.test(value) ||
        Number(value) < min ||
        Number(value) > max ||
        (field === 'blkioWeight' && Number(value) > 0 && Number(value) < 10))
    )
      issue([field], invalid(option))
  }
  if (Number(data.cpuQuotaCores) > 0 && (Number(data.cpuPeriodUs) || Number(data.cpuQuotaUs)))
    issue(['cpuQuotaCores'], i18n.t('ui.run.cpuConflict'))
  if (!data.noHealthcheck) {
    if (!uint(data.healthRetries)) issue(['healthRetries'], invalid('health-retries'))
    for (const [field, option] of [
      ['healthInterval', 'health-interval'],
      ['healthTimeout', 'health-timeout'],
      ['healthStartPeriod', 'health-start-period'],
      ['healthStartInterval', 'health-start-interval'],
    ] as const) {
      if (data[field] && !/^(?:\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h))+$/.test(data[field].trim()))
        issue([field], invalid(option))
    }
  }
  if (data.attach.some((item) => item.trim() && !['stdin', 'stdout', 'stderr'].includes(item.trim())))
    issue(['attach'], invalid('attach'))
  if (data.ulimits.some((item) => item.trim() && !/^[\w-]+=(?:-1|\d+)(?::(?:-1|\d+))?$/.test(item.trim())))
    issue(['ulimits'], invalid('ulimit'))
  if (
    data.dns.some((item) => item.trim() && !ipv4.safeParse(item.trim()).success && !ipv6.safeParse(item.trim()).success)
  )
    issue(['dns'], invalid('dns'))
  if (
    data.exposedPorts.some(
      (item) => item.trim() && (!/^\d+(?:\/(?:udp|tcp|sctp))?$/.test(item.trim()) || !port(Number(item.split('/')[0])))
    )
  )
    issue(['exposedPorts'], invalid('expose'))
  if (data.platform && !/^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)?$/.test(data.platform.trim()))
    issue(['platform'], invalid('platform'))
  if (data.gpus && !validGpuRequest(data.gpus.trim())) issue(['gpus'], invalid('gpus'))
  if (!['', 'default', 'process', 'hyperv'].includes(data.isolation)) issue(['isolation'], invalid('isolation'))
  if (!['', 'private', 'host'].includes(data.cgroupnsMode)) issue(['cgroupnsMode'], invalid('cgroupns'))
  const ip4 = data.ipv4Address.trim()
  const ip6 = data.ipv6Address.trim()
  if (ip4 && !ipv4.safeParse(ip4).success) issue(['ipv4Address'], i18n.t('ui.validation.ipv4Format'))
  if (ip6 && !ipv6.safeParse(ip6).success) issue(['ipv6Address'], i18n.t('ui.validation.ipv6Format'))
  if ((ip4 || ip6) && !isCustomNetwork(data.network.trim())) issue(['network'], i18n.t('ui.validation.staticIpNetwork'))
  if (data.autoRemove && data.restartPolicy !== 'no') issue(['restartPolicy'], i18n.t('ui.run.restartConflict'))
  if (data.restartPolicy === 'on-failure' && !uint(data.restartMaxRetry))
    issue(['restartMaxRetry'], i18n.t('ui.validation.restartMaxRetry'))
  if (!uint(data.memoryMb)) issue(['memoryMb'], i18n.t('ui.validation.memoryNegative'))
  if (!uint(data.cpuShares)) issue(['cpuShares'], i18n.t('ui.validation.cpuSharesNegative'))
  if (
    data.cpuQuotaCores &&
    (!/^(?:\d+\.?\d*|\.\d+)$/.test(data.cpuQuotaCores) || !Number.isFinite(Number(data.cpuQuotaCores)))
  )
    issue(['cpuQuotaCores'], i18n.t('ui.validation.cpuQuotaNegative'))
})

export const runContainerFormDefaultValues: RunContainerFormValues = {
  name: '',
  image: '',
  platform: '',
  healthCmd: '',
  healthInterval: '',
  healthTimeout: '',
  healthRetries: '',
  healthStartPeriod: '',
  healthStartInterval: '',
  noHealthcheck: false,
  logDriver: '',
  logOptions: [],
  user: '',
  workingDir: '',
  hostname: '',
  domainname: '',
  macAddress: '',
  stopSignal: '',
  stopTimeout: '',
  readOnly: false,
  init: false,
  pidsLimit: '',
  oomKillDisable: false,
  memoryReservationMb: '',
  memorySwapMb: '',
  memorySwappiness: '',
  cpuPeriodUs: '',
  cpuQuotaUs: '',
  cpuRealtimePeriodUs: '',
  cpuRealtimeRuntimeUs: '',
  cpusetCpus: '',
  cpusetMems: '',
  blkioWeight: '',
  deviceCgroupRules: [],
  oomScoreAdj: '',
  shmSizeMb: '',
  capAdd: [],
  capDrop: [],
  securityOpt: [],
  dns: [],
  dnsSearch: [],
  dnsOptions: [],
  extraHosts: [],
  sysctls: [],
  cgroupParent: '',
  runtime: '',
  pidMode: '',
  ipcMode: '',
  usernsMode: '',
  cgroupnsMode: '',
  groupAdd: [],
  links: [],
  devices: [],
  gpus: '',
  attach: [],

  isolation: '',

  storageOpt: [],
  volumeDriver: '',
  volumesFrom: [],
  ulimits: [],
  utsMode: '',
  pullPolicy: 'missing',
  envEntries: [],
  labelEntries: [],
  ports: [],
  volumes: [],
  publishAllPorts: false,
  network: 'bridge',
  networkAliases: [],
  exposedPorts: [],
  tmpfs: [],
  ipv4Address: '',
  ipv6Address: '',
  commandMode: 'raw',
  commandText: '',
  commandArgs: [],
  entrypointMode: 'raw',
  entrypointText: '',
  entrypointArgs: [],
  autoRemove: false,
  privileged: false,
  tty: false,
  openStdin: false,
  cpuShares: '',
  cpuQuotaCores: '',
  memoryMb: '',
  restartPolicy: 'unless-stopped',
  restartMaxRetry: '0',
}
