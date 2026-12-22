import { cn } from '@/shared/lib/utils'
import { CodeFile, Folder, SearchResults, SecurityReport } from '@/shared/components/empty-illustrations/documents'
import {
  Alerts,
  Audit,
  Environments,
  Forwarding,
  GitBranches,
  HostKeys,
  Registry,
  Schedule,
} from '@/shared/components/empty-illustrations/platform'
import {
  Containers,
  Events,
  Images,
  Networks,
  Stacks,
  Templates,
  Topology,
  Volumes,
} from '@/shared/components/empty-illustrations/resources'

const illustrations = {
  gitops: GitBranches,
  environments: Environments,
  registry: Registry,
  schedule: Schedule,
  alerts: Alerts,
  forwarding: Forwarding,
  hostKeys: HostKeys,
  audit: Audit,
  templates: Templates,
  containers: Containers,
  images: Images,
  stacks: Stacks,
  networks: Networks,
  volumes: Volumes,
  topology: Topology,
  events: Events,
  folder: Folder,
  file: CodeFile,
  security: SecurityReport,
  search: SearchResults,
}

export type IllustrationName = keyof typeof illustrations

export function EmptyIllustration({ name, compact }: { name: IllustrationName; compact: boolean }) {
  const Illustration = illustrations[name]
  return (
    <div
      className={cn(
        'relative mx-auto grid max-w-full place-items-center',
        compact ? 'mb-2 h-20 w-48' : 'mb-4 h-32 w-72'
      )}
      aria-hidden
    >
      <div className="absolute inset-0 bg-[radial-gradient(var(--border)_1px,transparent_1px)] mask-radial-from-40% mask-radial-to-75% bg-size-[12px_12px]" />
      <svg
        className="relative w-full text-primary"
        viewBox="0 0 288 112"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <Illustration />
      </svg>
    </div>
  )
}
