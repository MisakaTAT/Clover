import { Badge } from '@/shared/ui/badge'

export function AppTags({ tags }: { tags: string[] }) {
  if (!tags.length) return null
  return (
    <div className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <Badge key={tag} variant="secondary" className="max-w-full bg-foreground/5 px-1.5 text-2xs">
          <span className="truncate" title={tag}>
            {tag}
          </span>
        </Badge>
      ))}
    </div>
  )
}
