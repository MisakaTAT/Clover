import type { ScannerAvailability } from '@/types/app-bindings'

export function scannerName(scanner: string) {
  switch (scanner) {
    case 'trivy':
      return 'Trivy'
    case 'docker-trivy':
      return 'Trivy (Docker)'
    case 'grype':
      return 'Grype'
    default:
      return scanner
  }
}

export function scanCapabilities(engine: string, scanners: ScannerAvailability) {
  const trivy = scanners.trivy_cli || scanners.docker_fallback
  const grype = scanners.grype_cli
  const manual = engine === 'grype' ? grype : engine === 'trivy' ? trivy : trivy || grype
  // Safe-Pull only attempts a missing scan when a host CLI is available.
  return { manual, onUpdate: manual && (scanners.trivy_cli || scanners.grype_cli) }
}
