import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tag } from 'lucide-react'
import { qk } from '@/shared/api/query-keys'
import { commands, type Image } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { MonoInput } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { normalizeRegistryHost, imageRefLabel } from '@/shared/lib/docker-image-ref'
import { useRegistries } from '@/features/registries/api/use-registries'

interface Props {
  envId: string
  image: Image
  isBusy: (ref: string) => boolean
  close: () => void
}

export function ImageTagDialog({ envId, image, isBusy, close }: Props) {
  const { t } = useTranslation()
  const [customRepo, setRepo] = useState<string>()
  const [tag, setTag] = useState('')
  const registries = useRegistries()
  const original = image.repository === '<none>' ? '' : image.repository
  const path = original.replace(/^(?:localhost|[^/]*[.:][^/]*)\//i, '')
  const suggestions = registries.data?.map((row) => {
    const host = normalizeRegistryHost(row.server_address)
    return { ...row, repo: host + '/' + path }
  })
  const repo = customRepo ?? suggestions?.find((row) => row.is_default)?.repo ?? original
  const conflict = Boolean(repo.trim() && tag.trim() && isBusy(repo.trim() + ':' + tag.trim()))
  const save = useInvalidatingMutation({
    mutationFn: () => commands.tagImage(envId, { source_image: image.id, repo: repo.trim(), tag: tag.trim() }),
    invalidate: [qk.images(envId)],
    onSuccess: close,
  })
  const refLabel = imageRefLabel(image)
  return (
    <StandardDialog open onOpenChange={close} title={t('ui.images.tag')} icon={Tag} disableClose={save.isPending}>
      <form
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault()
          if (!conflict) save.mutate()
        }}
      >
        <p className="truncate font-mono text-xs text-muted-foreground" title={refLabel}>
          {refLabel}
        </p>
        <label className="grid gap-1.5">
          {t('ui.images.colRepository')}
          <MonoInput
            required
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="ghcr.io/org/app"
            list="registry-repos"
          />
          <datalist id="registry-repos">
            {suggestions?.map((row) => (
              <option key={row.id} value={row.repo}>
                {row.name}
                {row.is_default ? ' · ' + t('ui.common.default') : ''}
              </option>
            ))}
          </datalist>
        </label>
        <label className="grid gap-1.5">
          {t('ui.images.colTags')}
          <MonoInput required value={tag} onChange={(e) => setTag(e.target.value)} placeholder="v1.0" maxLength={128} />
        </label>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={close}>
            {t('ui.common.cancel')}
          </Button>
          <Button
            type="submit"
            title={conflict ? t('ui.images.busy') : undefined}
            disabled={conflict || save.isPending || !repo.trim() || !tag.trim()}
          >
            {t('ui.images.tag')}
          </Button>
        </div>
      </form>
    </StandardDialog>
  )
}
