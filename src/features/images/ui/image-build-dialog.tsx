import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderOpen, Hammer } from 'lucide-react'
import type { ImageOperation } from '@/types/app-bindings'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { pickFile } from '@/shared/lib/file-dialogs'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/tabs'

type BuildRequest = Extract<ImageOperation, { kind: 'build' }>

interface Props {
  initial?: BuildRequest
  start: (request: ImageOperation) => void
  close: () => void
}

export function ImageBuildDialog({ initial, start, close }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const options = initial?.options
  const source = options?.context
  const [image, setImage] = useState(initial?.image ?? '')
  const [archive, setArchive] = useState(source?.kind === 'archive')
  const [content, setContent] = useState(source?.kind === 'inline' ? source.content : '')
  const [path, setPath] = useState(source?.kind === 'archive' ? source.path : '')
  const [dockerfile, setDockerfile] = useState(source?.kind === 'archive' ? source.dockerfile : 'Dockerfile')
  const [platform, setPlatform] = useState(options?.platform ?? '')
  const [target, setTarget] = useState(options?.target ?? '')
  const [noCache, setNoCache] = useState(options?.no_cache ?? false)
  const [pull, setPull] = useState(options?.pull ?? false)
  const valid = image.trim() && (archive ? path && dockerfile.trim() : content.trim())

  async function selectArchive() {
    const file = await pickFile({
      defaultPath: path || undefined,
      filters: [{ name: 'Docker build context', extensions: ['tar', 'tgz', 'gz', 'xz', 'bz2'] }],
    })
    if (file) setPath(file)
  }
  return (
    <StandardDialog
      open
      onOpenChange={close}
      icon={Hammer}
      title={t('ui.images.build')}
      widthClassName="w-[min(640px,94vw)]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form={id} disabled={!valid}>
            <Hammer />
            {t('ui.images.buildAction')}
          </Button>
        </div>
      }
    >
      <form
        id={id}
        className="space-y-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          start({
            kind: 'build',
            image: image.trim(),
            options: {
              context: archive ? { kind: 'archive', path, dockerfile: dockerfile.trim() } : { kind: 'inline', content },
              platform: platform.trim(),
              target: target.trim(),
              no_cache: noCache,
              pull,
            },
          })
        }}
      >
        <div className="grid grid-cols-[2fr_1.3fr_1fr] gap-3 [&_label]:min-w-0">
          <label className="grid gap-1.5">
            {t('ui.images.imageRef')}
            <Input required placeholder="my-app:latest" value={image} onChange={(e) => setImage(e.target.value)} />
          </label>
          <label className="grid gap-1.5">
            {t('ui.images.platform')}
            <Input placeholder="linux/amd64" value={platform} onChange={(e) => setPlatform(e.target.value)} />
          </label>
          <label className="grid gap-1.5">
            {t('ui.images.target')}
            <Input placeholder="production" value={target} onChange={(e) => setTarget(e.target.value)} />
          </label>
        </div>
        <div className="space-y-2">
          <Tabs value={archive ? 'archive' : 'inline'} onValueChange={(value) => setArchive(value === 'archive')}>
            <TabsList>
              <TabsTrigger value="inline">Dockerfile</TabsTrigger>
              <TabsTrigger value="archive">{t('ui.images.archive')}</TabsTrigger>
            </TabsList>
          </Tabs>
          {archive ? (
            <>
              <div className="flex items-center gap-2">
                <Input
                  aria-label={t('ui.images.archive')}
                  readOnly
                  value={path}
                  title={path}
                  placeholder="project.tar.gz"
                />
                <Button type="button" variant="outline" onClick={() => void selectArchive()}>
                  <FolderOpen />
                  {t('ui.common.selectFile')}
                </Button>
              </div>
              <label className="grid gap-1.5">
                {t('ui.images.dockerfilePath')}
                <Input
                  required
                  value={dockerfile}
                  onChange={(e) => setDockerfile(e.target.value)}
                  placeholder="docker/Dockerfile"
                />
              </label>
            </>
          ) : (
            <Textarea
              required
              aria-label="Dockerfile"
              spellCheck={false}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={'FROM alpine:latest\nCMD ["echo", "Hello"]'}
              className="field-sizing-fixed h-[clamp(104px,calc(80vh-342px),240px)] resize-none font-mono text-xs leading-5 md:text-xs"
            />
          )}
          <p className="text-xs leading-5 text-muted-foreground">
            {archive ? t('ui.images.archiveHelp') : t('ui.images.inlineHelp')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-2">
            <Checkbox checked={pull} onCheckedChange={setPull} />
            {t('ui.images.pullBase')}
          </label>
          <label className="flex items-center gap-2">
            <Checkbox checked={noCache} onCheckedChange={setNoCache} />
            {t('ui.images.noCache')}
          </label>
        </div>
      </form>
    </StandardDialog>
  )
}
