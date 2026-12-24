import { describe, expect, it } from 'vitest'
import { parseDockerRun } from '@/features/containers/lib/docker-run-command'

describe('parseDockerRun', () => {
  it('parses a common docker run command into form values', () => {
    const result = parseDockerRun(
      'docker run -dit --name web --pull=always -p 127.0.0.1:8080:80/tcp -v "/srv/web:/app:ro" -e "API_URL=https://example.test?a=b" --restart=on-failure:3 --cpus=0.5 -m 512m nginx:alpine sh -c "node server.js"'
    )
    expect(result).toMatchObject({
      name: 'web',
      image: 'nginx:alpine',
      pullPolicy: 'always',
      openStdin: true,
      tty: true,
      ports: [{ hostIp: '127.0.0.1', hostPort: 8080, containerPort: 80, protocol: 'tcp' }],
      volumes: [{ hostPath: '/srv/web', containerPath: '/app', readOnly: true }],
      restartPolicy: 'on-failure',
      restartMaxRetry: '3',
      cpuQuotaCores: '0.5',
      memoryMb: '512',
      commandArgs: [{ value: 'sh' }, { value: '-c' }, { value: 'node server.js' }],
    })
  })

  it('applies repeated flags in order and stops option parsing at the image', () => {
    const form = parseDockerRun(
      'docker run -ditw/app --tty=false --workdir /data --dns 1.1.1.1 --dns=8.8.8.8 --health-cmd true --no-healthcheck alpine --privileged'
    )
    expect(form).toMatchObject({
      workingDir: '/data',
      openStdin: true,
      tty: false,
      dns: ['1.1.1.1', '8.8.8.8'],
      noHealthcheck: true,
      healthCmd: '',
      privileged: false,
      commandArgs: [{ value: '--privileged' }],
    })
    expect(() => parseDockerRun('docker run --detach=false alpine')).toThrow()
    expect(() => parseDockerRun('docker run --constructor=value alpine')).toThrow()
  })

  it('rejects host shell operators and unknown options', () => {
    expect(() => parseDockerRun('docker run nginx | sh')).toThrow()
    expect(() => parseDockerRun('docker run --unknown nginx')).toThrow()
  })

  it('keeps resource, network and security options instead of dropping them', () => {
    const result = parseDockerRun(
      'docker run --read-only --init --oom-kill-disable --pids-limit 256 --memory-reservation 256m --memory-swap 1g --shm-size 128m --cpuset-cpus 0-2 --dns 1.1.1.1 --dns-search example.test --add-host host:127.0.0.1 --tmpfs /run:size=64m --expose 8080/udp --network-alias api --cap-add NET_ADMIN --cap-drop ALL --security-opt no-new-privileges --sysctl ' +
        'net.ipv4.' +
        'ip_forward=1 --stop-signal SIGTERM --stop-timeout 10 alpine'
    )
    expect(result).toMatchObject({
      image: 'alpine',
      readOnly: true,
      init: true,
      oomKillDisable: true,
      pidsLimit: '256',
      memoryReservationMb: '256',
      memorySwapMb: '1024',
      shmSizeMb: '128',
      cpusetCpus: '0-2',
      dns: ['1.1.1.1'],
      dnsSearch: ['example.test'],
      extraHosts: ['host:127.0.0.1'],
      tmpfs: [{ key: '/run', value: 'size=64m' }],
      exposedPorts: ['8080/udp'],
      networkAliases: ['api'],
      capAdd: ['NET_ADMIN'],
      capDrop: ['ALL'],
      securityOpt: ['no-new-privileges'],
      sysctls: [{ key: 'net.ipv4.' + 'ip_forward', value: '1' }],
      stopSignal: 'SIGTERM',
      stopTimeout: '10',
    })
  })

  it('keeps health, logging, GPU and advanced runtime options', () => {
    const result = parseDockerRun(
      'docker run --health-cmd "curl -f http://localhost/health" --health-interval 10s --health-timeout 2s --health-retries 3 --health-start-period 5s --health-start-interval 1s --log-driver json-file --log-opt max-size=10m --gpus all --attach stdout --isolation default --cpu-rt-period 1000000 --cpu-rt-runtime 500000 --cpuset-mems 0 --blkio-weight 500 --oom-score-adj 10 --device-cgroup-rule "c 10:200 rwm" --storage-opt size=20G --volume-driver local --volumes-from data --ulimit nofile=1024:2048 --uts host alpine'
    )
    expect(result).toMatchObject({
      healthCmd: 'curl -f http://localhost/health',
      healthInterval: '10s',
      healthTimeout: '2s',
      healthRetries: '3',
      healthStartPeriod: '5s',
      healthStartInterval: '1s',
      logDriver: 'json-file',
      logOptions: [{ key: 'max-size', value: '10m' }],
      gpus: 'all',
      attach: ['stdout'],
      cpuRealtimePeriodUs: '1000000',
      cpuRealtimeRuntimeUs: '500000',
      cpusetMems: '0',
      blkioWeight: '500',
      oomScoreAdj: '10',
      deviceCgroupRules: ['c 10:200 rwm'],
      storageOpt: [{ key: 'size', value: '20G' }],
      volumeDriver: 'local',
      volumesFrom: ['data'],
      ulimits: ['nofile=1024:2048'],
      utsMode: 'host',
    })
  })
  it('isolates successive previews and keeps mount modes and unlimited swap', () => {
    const input =
      'docker run --dns 1.1.1.1 --cap-add NET_ADMIN --tmpfs /run --device /dev/video0 --memory-swap=-1 -v /srv:/data:ro,Z alpine'
    parseDockerRun(input)
    expect(parseDockerRun(input)).toMatchObject({
      dns: ['1.1.1.1'],
      devices: [{ containerPath: '/dev/video0' }],
      volumes: [{ readOnly: true, options: 'Z' }],
      memorySwapMb: '-1',
    })
    expect(parseDockerRun('docker run alpine')).toMatchObject({ dns: [], capAdd: [], devices: [], tmpfs: [] })
  })
})
