import { describe, expect, it } from 'vitest'
import {
  addServiceToYaml,
  duplicateServiceInYaml,
  extractYamlEnvRefs,
  parseComposeYaml,
  removeServiceFromYaml,
  removeTopResourceFromYaml,
  SERVICE_SNIPPETS,
  updateServiceInYaml,
  upsertTopResourceInYaml,
} from '@/features/stacks/model/compose-ast'

describe('compose-ast lossless round-trip', () => {
  const fixture = `# Top comment
x-common: &common
  logging:
    driver: json-file

services:
  # Primary web service
  web:
    <<: *common
    image: nginx:alpine
    restart: unless-stopped
    cap_add:
      - NET_ADMIN
    ports:
      - "127.0.0.1:8080:80/tcp"
    volumes:
      - ./html:/usr/share/nginx/html:ro
    environment:
      - APP_ENV=production
      - API_TOKEN=\${API_TOKEN}
      - OPTIONAL=\${OPT_VAR:-default}
    depends_on:
      db:
        condition: service_healthy
    networks:
      - app_net
  db:
    image: postgres:16-alpine
    volumes:
      - pgdata:/var/lib/postgresql/data
networks:
  app_net:
    driver: bridge
volumes:
  pgdata:
`

  it('extracts required vs optional environment variable references and skips escaped $$', () => {
    const { requiredVars, referencedVars } = extractYamlEnvRefs(
      'A=${REQ}\nB=${OPT:-fallback}\nC=$BARE\nD=$$LITERAL\nE=${REQ_MSG:?must set}'
    )
    expect(requiredVars).toEqual(['BARE', 'REQ', 'REQ_MSG'])
    expect(referencedVars).toEqual(['BARE', 'OPT', 'REQ', 'REQ_MSG'])
  })

  it('parses services, top resources, and unmodeled extra keys accurately', () => {
    const parsed = parseComposeYaml(fixture)
    expect(parsed.ok).toBe(true)
    expect(parsed.model?.services.map((s) => s.name)).toEqual(['web', 'db'])
    const web = parsed.model!.services[0]
    expect(web.ports).toEqual([{ hostIp: '127.0.0.1', hostPort: '8080', containerPort: '80', protocol: 'tcp' }])
    expect(web.volumes).toEqual([{ source: './html', target: '/usr/share/nginx/html', readOnly: true }])
    expect(web.environment).toEqual([
      { key: 'APP_ENV', value: 'production' },
      { key: 'API_TOKEN', value: '${API_TOKEN}' },
      { key: 'OPTIONAL', value: '${OPT_VAR:-default}' },
    ])
    expect(web.dependsOn).toEqual(['db'])
    expect(web.extraKeys).toContain('cap_add')
    expect(parsed.requiredVars).toEqual(['API_TOKEN'])
    expect(parsed.referencedVars).toEqual(['API_TOKEN', 'OPT_VAR'])
    expect(parsed.model!.networks).toEqual([{ name: 'app_net', external: false, driver: 'bridge' }])
    expect(parsed.model!.volumes).toEqual([{ name: 'pgdata', external: false, driver: '' }])
  })

  it('preserves comments, anchors, unmodeled fields, and list env style when updating a service', () => {
    const parsed = parseComposeYaml(fixture)
    const web = { ...parsed.model!.services[0], image: 'nginx:1.27-alpine', cpuLimit: '1.5', memoryLimit: '512M' }
    const nextYaml = updateServiceInYaml(fixture, 'web', web)
    expect(nextYaml).toContain('# Top comment')
    expect(nextYaml).toContain('# Primary web service')
    expect(nextYaml).toContain('x-common: &common')
    expect(nextYaml).toContain('cap_add:')
    expect(nextYaml).toContain('NET_ADMIN')
    expect(nextYaml).toContain('condition: service_healthy')
    expect(nextYaml).toContain('image: nginx:1.27-alpine')
    expect(nextYaml).toContain('- APP_ENV=production')
    expect(nextYaml).toContain('cpus: "1.5"')
    expect(nextYaml).toContain('memory: 512M')
  })

  it('supports adding, duplicating, renaming, and removing services and top resources', () => {
    let yaml = addServiceToYaml(fixture, SERVICE_SNIPPETS.redis())
    expect(parseComposeYaml(yaml).model?.services.map((s) => s.name)).toEqual(['web', 'db', 'redis'])
    expect(parseComposeYaml(yaml).model?.volumes.map((v) => v.name)).toContain('redis_data')

    yaml = duplicateServiceInYaml(yaml, 'redis')
    expect(parseComposeYaml(yaml).model?.services.map((s) => s.name)).toEqual(['web', 'db', 'redis', 'redis-copy'])

    const copy = parseComposeYaml(yaml).model!.services.find((s) => s.name === 'redis-copy')!
    yaml = updateServiceInYaml(yaml, 'redis-copy', { ...copy, name: 'cache' })
    expect(parseComposeYaml(yaml).model?.services.map((s) => s.name)).toEqual(['web', 'db', 'redis', 'cache'])

    yaml = removeServiceFromYaml(yaml, 'cache')
    expect(parseComposeYaml(yaml).model?.services.map((s) => s.name)).toEqual(['web', 'db', 'redis'])

    yaml = upsertTopResourceInYaml(yaml, 'networks', null, { name: 'ext_net', external: true, driver: '' })
    expect(parseComposeYaml(yaml).model?.networks).toContainEqual({ name: 'ext_net', external: true, driver: '' })

    yaml = removeTopResourceFromYaml(yaml, 'networks', 'ext_net')
    expect(parseComposeYaml(yaml).model?.networks.map((n) => n.name)).not.toContain('ext_net')
  })

  it('reports syntax errors cleanly without throwing', () => {
    const invalid = parseComposeYaml('services:\n  web:\n    image: [unclosed')
    expect(invalid.ok).toBe(false)
    expect(invalid.model).toBeNull()
    expect(invalid.error?.message).toBeTruthy()
  })
})
