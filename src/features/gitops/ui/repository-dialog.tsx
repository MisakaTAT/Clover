import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch } from 'lucide-react'
import { qk } from '@/shared/api/query-keys'
import { commands, type GitRepositoryInput, type GitAuthType, type GitRepositorySummary } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { FilterSelect } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { authLabels } from '@/features/gitops/model/repository-form'

export function RepositoryDialog({
  row,
  onClose,
  onSaved,
}: {
  row?: GitRepositorySummary
  onClose: () => void
  onSaved: (repo: GitRepositorySummary) => void
}) {
  const { t } = useTranslation()
  const [auth, setAuth] = useState<GitAuthType>(row?.auth_type ?? 'none')
  const [sameUrl, setSameUrl] = useState(true)
  const keepCredential = sameUrl && row?.auth_type === auth
  const save = useInvalidatingMutation({
    mutationFn: (input: GitRepositoryInput) =>
      row ? commands.updateGitRepository(row.id, input) : commands.createGitRepository(input),
    gcTime: 0,
    invalidate: [qk.gitRepositories()],
    onSuccess: onSaved,
  })
  return (
    <StandardDialog
      open
      onOpenChange={onClose}
      disableClose={save.isPending}
      icon={GitBranch}
      title={t(row ? 'ui.gitops.edit' : 'ui.gitops.add')}
      widthClassName="w-[min(520px,95vw)]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form="git-repository" disabled={save.isPending}>
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <form
        id="git-repository"
        onSubmit={(e) => {
          e.preventDefault()
          const fields = new FormData(e.currentTarget)
          const field = (key: string) => String(fields.get(key) ?? '').trim()
          const input = {
            name: field('name'),
            url: field('url'),
            default_branch: field('default_branch'),
            auth_type: auth,
            username: field('username') || null,
            secret: field('secret') || null,
          }
          save.mutate(input)
        }}
      >
        <fieldset disabled={save.isPending} className="grid gap-4 text-sm [&_label]:grid [&_label]:gap-1.5">
          <label>
            {t('ui.common.name')}
            <Input name="name" placeholder="prod-stacks" defaultValue={row?.name} required />
          </label>
          <label>
            {t('ui.gitops.url')}
            <Input
              name="url"
              defaultValue={row?.url}
              onChange={(event) => setSameUrl(event.target.value.trim() === row?.url)}
              placeholder={auth === 'ssh_key' ? 'git@github.com:org/repo.git' : 'https://github.com/org/repo.git'}
              required
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label>
              {t('ui.gitops.defaultBranch')}
              <Input name="default_branch" placeholder="main" defaultValue={row?.default_branch ?? 'main'} required />
            </label>
            <div className="grid min-w-0 gap-1.5">
              {t('ui.gitops.auth')}
              <FilterSelect
                size="default"
                className="w-full"
                label={t('ui.gitops.auth')}
                value={auth}
                onValueChange={(next) => {
                  setAuth(next as GitAuthType)
                }}
                options={(['none', 'https_token', 'ssh_key'] as const).map((value) => ({
                  value,
                  label: t(authLabels[value]),
                }))}
              />
            </div>
          </div>
          {auth !== 'none' && (
            <>
              <label>
                {t('ui.registries.user')}
                <Input
                  name="username"
                  defaultValue={row?.username ?? ''}
                  placeholder={auth === 'ssh_key' ? 'git' : 'oauth2'}
                  autoComplete="off"
                />
              </label>
              <label>
                {t(authLabels[auth])}
                {auth === 'ssh_key' ? (
                  <Textarea
                    name="secret"
                    placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    rows={5}
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono text-xs"
                  />
                ) : (
                  <Input
                    type="password"
                    name="secret"
                    autoComplete="new-password"
                    placeholder={t(keepCredential ? 'ui.placeholders.keepCredential' : 'ui.placeholders.accessToken')}
                  />
                )}
                {auth === 'ssh_key' && keepCredential && (
                  <span className="text-xs text-muted-foreground">{t('ui.gitops.keep')}</span>
                )}
              </label>
            </>
          )}
        </fieldset>
      </form>
    </StandardDialog>
  )
}
