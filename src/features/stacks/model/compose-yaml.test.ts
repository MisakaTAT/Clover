import { describe, expect, it } from 'vitest'
import { extractYamlEnvRefs, STACK_TEMPLATES, validateComposeYaml } from '@/features/stacks/model/compose-yaml'

describe('compose-yaml validation and variable extraction', () => {
  it('validates clean compose YAML and extracts required vs defaulted env vars', () => {
    const yaml = `services:
  app:
    image: nginx:\${TAG:-alpine}
    environment:
      SECRET: \${API_SECRET}
      PLAIN: $HOST_TOKEN
      LITERAL: $$NOT_A_VAR
`
    const result = validateComposeYaml(yaml)
    expect(result.ok).toBe(true)
    expect(result.error).toBeNull()
    expect(result.referencedVars).toEqual(['API_SECRET', 'HOST_TOKEN', 'TAG'])
    expect(result.requiredVars).toEqual(['API_SECRET', 'HOST_TOKEN'])
  })

  it('reports syntax errors with line numbers and rejects non-mapping roots', () => {
    const badSyntax = validateComposeYaml('services:\n  web:\n    ports: [80\n')
    expect(badSyntax.ok).toBe(false)
    expect(badSyntax.error?.message).toBeTruthy()
    expect(badSyntax.error?.line).toBeGreaterThan(0)

    const scalarRoot = validateComposeYaml('- just-a-list\n')
    expect(scalarRoot.ok).toBe(false)
    expect(scalarRoot.error?.message).toContain('mapping')
  })

  it('keeps all starter templates valid', () => {
    for (const template of STACK_TEMPLATES) {
      expect(validateComposeYaml(template.yaml).ok).toBe(true)
    }
    expect(extractYamlEnvRefs('')).toEqual({ requiredVars: [], referencedVars: [] })
  })
})
