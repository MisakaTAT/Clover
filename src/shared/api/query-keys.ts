const environment = (envId: string) => ['environment', envId] as const

export const qk = {
  environment,
  recentContainers: (id: string) => [...environment(id), 'recent-containers'] as const,
  recentHost: (id: string) => [...environment(id), 'recent-host'] as const,
  recentForwardTraffic: () => ['recent-forward-traffic'] as const,
  activity: () => ['activity'] as const,
  inlineStats: (id: string, running: string[]) => [...environment(id), 'containers', 'inline-stats', running] as const,
  restartCounts: (id: string, containers: string[]) =>
    [...environment(id), 'containers', 'restart-counts', containers] as const,
  recreateSpec: (id: string, container: string) =>
    [...environment(id), 'containers', container, 'recreate-spec'] as const,
  statsHistory: (id: string, container: string) =>
    [...environment(id), 'containers', container, 'stats-history'] as const,
  volumeFiles: (id: string, target: string) => [...environment(id), 'files', 'volume', target] as const,
  files: (id: string, kind: 'volume' | 'container', target: string, dir: string) =>
    [...environment(id), 'files', kind, target, dir] as const,
  jobs: () => ['scheduled-jobs'] as const,
  channels: () => ['notification-channels'] as const,
  environments: () => ['environments'] as const,
  desktopSettings: () => ['desktop-settings'] as const,
  systemFonts: () => ['system-fonts'] as const,
  localSockets: () => ['local-sockets'] as const,
  sshConfigHosts: () => ['ssh-config-hosts'] as const,

  stacks: (envId: string) => [...environment(envId), 'stacks'] as const,
  stackDetail: (envId: string, stackId: string) => [...environment(envId), 'stacks', stackId] as const,
  composeCli: (envId: string) => [...environment(envId), 'compose-cli'] as const,
  stackLogs: (envId: string, stackId: string, tail: number, timestamps: boolean, service: string | null) =>
    [...environment(envId), 'stack-logs', stackId, tail, timestamps, service] as const,

  containers: (envId: string) => [...environment(envId), 'containers'] as const,

  gitRepositories: () => ['git-repositories'] as const,
  gitBindings: (envId: string) => [...environment(envId), 'stacks', 'git-bindings'] as const,
  gitBinding: (envId: string, stackId: string) => [...environment(envId), 'stacks', stackId, 'git'] as const,
  networkSettings: () => ['network-settings'] as const,
  registries: () => ['registries'] as const,
  securityPolicy: (envId: string) => [...environment(envId), 'security', 'policy'] as const,
  securityScanners: (envId: string) => [...environment(envId), 'security', 'scanners'] as const,
  securityScans: (envId: string) => [...environment(envId), 'security', 'scans'] as const,
  securityOverview: (envId: string) => [...environment(envId), 'security', 'overview'] as const,
  securityReport: (envId: string, id: string) => [...environment(envId), 'security', 'report', id] as const,
  imageUpdates: (envId: string) => [...environment(envId), 'images', 'updates'] as const,
  images: (envId: string) => [...environment(envId), 'images'] as const,
  imageInspect: (envId: string, imageId: string) => [...environment(envId), 'images', imageId, 'inspect'] as const,
  imageHistory: (envId: string, imageId: string) => [...environment(envId), 'images', imageId, 'history'] as const,

  hostMetrics: (envId: string) => [...environment(envId), 'host-metrics'] as const,
  hostDiskUsage: (envId: string) => [...environment(envId), 'host-disk-usage'] as const,
  dockerDiskDetails: (envId: string) => [...environment(envId), 'docker-disk-details'] as const,
  diskCleanup: (envId: string) => [...environment(envId), 'disk-cleanup'] as const,
  dockerDiskUsage: (envId: string) => [...environment(envId), 'docker-disk-usage'] as const,
  dashboard: (envId: string) => [...environment(envId), 'dashboard'] as const,
  topology: (envId: string) => [...environment(envId), 'topology'] as const,
  networkDetail: (envId: string, id: string) => [...environment(envId), 'networks', id, 'detail'] as const,
  networks: (envId: string) => [...environment(envId), 'networks'] as const,

  volumes: (envId: string) => [...environment(envId), 'volumes'] as const,
  volumeInspect: (envId: string, name: string) => [...environment(envId), 'volumes', name, 'inspect'] as const,

  dockerAccess: (envId: string) => [...environment(envId), 'access'] as const,
  dockerDaemon: (envId: string) => [...environment(envId), 'daemon'] as const,

  forwardTargets: (envId: string, container: string) =>
    [...environment(envId), 'containers', container, 'forward-targets'] as const,
  portForwards: () => ['port-forwards'] as const,

  knownHosts: () => ['known-hosts'] as const,

  localAddresses: () => ['local-addresses'] as const,

  appstoreSettings: () => ['appstore', 'settings'] as const,
  appstoreCacheInfo: () => ['appstore', 'cache-info'] as const,
  apps: (sourceId: string | null) => ['appstore', sourceId, 'apps'] as const,
  appDetail: (sourceId: string | null, appKey: string | null) =>
    ['appstore', sourceId, 'apps', appKey, 'detail'] as const,
  appIcons: (sourceId: string) => ['appstore', sourceId, 'icons'] as const,
  appIcon: (sourceId: string, key: string) => ['appstore', sourceId, 'icons', key] as const,
  appIconBatch: (sourceId: string, keys: string[]) => ['appstore', sourceId, 'icons', keys] as const,
} as const
