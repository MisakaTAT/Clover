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

// Saved reports identify the engine, while live status also identifies the runtime.
export function scannerRuntime(scanner: string) {
  const name = scannerName(scanner)
  return scanner === 'trivy' || scanner === 'grype' ? name + ' (CLI)' : name
}
