import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileKey, GitBranch } from 'lucide-react'
import { getErrorMessage, toastAppError } from '@/shared/lib/errors'
import { qk } from '@/shared/api/query-keys'
import { commands, type GitRepositoryInput, type GitAuthType, type GitRepositorySummary } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { FilterSelect, MonoInput, MonoTextarea } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
import { PasswordInput } from '@/shared/components/password-input'
import { Input } from '@/shared/ui/input'
import { authLabels } from '@/features/gitops/model/repository-form'

type RepoFieldKey = 'name' | 'url' | 'default_branch'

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
  const id = useId()
  const [auth, setAuth] = useState<GitAuthType>(row?.auth_type ?? 'none')
  const [sameUrl, setSameUrl] = useState(true)
  const [privateKey, setPrivateKey] = useState('')
  const [clearPassphrase, setClearPassphrase] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<RepoFieldKey, string>>>({})
  const [picking, setPicking] = useState(false)
  const keepCredential = sameUrl && row?.auth_type === auth
  const keepKey = keepCredential && auth === 'ssh_key' && !privateKey.trim()
  const canClear = keepKey && row.has_passphrase
  const save = useInvalidatingMutation({
    mutationFn: (input: GitRepositoryInput) =>
      row ? commands.updateGitRepository(row.id, input) : commands.createGitRepository(input),
    gcTime: 0,
    invalidate: [qk.gitRepositories()],
    onSuccess: onSaved,
  })
  function clearFieldError(key: RepoFieldKey) {
    setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev))
  }
  function changeKey(key: string) {
    setPrivateKey(key)
    setClearPassphrase(false)
    if (save.error) save.reset()
  }
  async function pickKey() {
    setPicking(true)
    try {
      const key = await commands.pickGitPrivateKey()
      if (key) changeKey(key)
    } catch (error) {
      toastAppError(error)
    } finally {
      setPicking(false)
    }
  }
  const secretError =
    (save.error as { code?: string } | null)?.code === 'gitops.secret_required'
      ? getErrorMessage(save.error)
      : undefined
  const busy = picking || save.isPending
  return (
    <StandardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      disableClose={busy}
      icon={GitBranch}
      title={t(row ? 'ui.gitops.edit' : 'ui.gitops.add')}
      widthClassName="w-[min(520px,95vw)]"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t('ui.common.cancel')}
          </Button>
          <Button type="submit" form="git-repository" disabled={busy}>
            {t('ui.common.save')}
          </Button>
        </div>
      }
    >
      <form
        id="git-repository"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const fields = new FormData(e.currentTarget)
          const field = (key: string) => String(fields.get(key) ?? '').trim()
          const name = field('name')
          const url = field('url')
          const default_branch = field('default_branch')
          const nextErrors: Partial<Record<RepoFieldKey, string>> = {}
          if (!name) nextErrors.name = t('ui.validation.nameRequired')
          if (!url) nextErrors.url = t('ui.validation.urlRequired')
          if (!default_branch) nextErrors.default_branch = t('ui.validation.branchRequired')
          if (Object.keys(nextErrors).length) {
            setFieldErrors(nextErrors)
            return
          }
          setFieldErrors({})
          const input = {
            name,
            url,
            default_branch,
            auth_type: auth,
            username: field('username') || null,
            secret: field('secret') || null,
            passphrase: String(fields.get('passphrase') ?? '') || null,
            clear_passphrase: canClear && clearPassphrase,
          }
          save.mutate(input)
        }}
      >
        <fieldset disabled={busy} className="grid gap-4 text-sm [&_label]:grid [&_label]:gap-1.5">
          <label>
            {t('ui.common.name')}
            <Input
              name="name"
              placeholder="prod-stacks"
              defaultValue={row?.name}
              required
              aria-invalid={!!fieldErrors.name}
              aria-describedby={fieldErrors.name ? id + '-name-error' : undefined}
              onChange={() => clearFieldError('name')}
            />
            {fieldErrors.name && (
              <p id={id + '-name-error'} role="alert" className="text-xs text-destructive">
                {fieldErrors.name}
              </p>
            )}
          </label>
          <label>
            {t('ui.gitops.url')}
            <MonoInput
              name="url"
              defaultValue={row?.url}
              aria-invalid={!!fieldErrors.url}
              aria-describedby={fieldErrors.url ? id + '-url-error' : undefined}
              onChange={(event) => {
                setSameUrl(event.target.value.trim() === row?.url)
                setClearPassphrase(false)
                clearFieldError('url')
                if (save.error) save.reset()
              }}
              placeholder={auth === 'ssh_key' ? 'git@github.com:org/repo.git' : 'https://github.com/org/repo.git'}
              required
            />
            {fieldErrors.url && (
              <p id={id + '-url-error'} role="alert" className="text-xs text-destructive">
                {fieldErrors.url}
              </p>
            )}
            {auth === 'https_token' && (
              <span className="text-xs text-muted-foreground">{t('ui.gitops.tokenHint')}</span>
            )}
          </label>
          <div className="grid grid-cols-2 items-start gap-3">
            <label>
              {t('ui.gitops.defaultBranch')}
              <MonoInput
                name="default_branch"
                placeholder="main"
                defaultValue={row?.default_branch ?? 'main'}
                required
                aria-invalid={!!fieldErrors.default_branch}
                aria-describedby={fieldErrors.default_branch ? id + '-branch-error' : undefined}
                onChange={() => clearFieldError('default_branch')}
              />
              {fieldErrors.default_branch && (
                <p id={id + '-branch-error'} role="alert" className="text-xs text-destructive">
                  {fieldErrors.default_branch}
                </p>
              )}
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
                  changeKey('')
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
                <MonoInput
                  name="username"
                  defaultValue={row?.username ?? ''}
                  placeholder={auth === 'ssh_key' ? 'git' : 'oauth2'}
                  autoComplete="off"
                />
              </label>
              {auth === 'ssh_key' ? (
                <>
                  <div className="grid gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="git-private-key">{t(authLabels[auth])}</label>
                      <Button type="button" size="sm" variant="outline" onClick={pickKey}>
                        <FileKey />
                        {t('ui.gitops.pickKey')}
                      </Button>
                    </div>
                    <MonoTextarea
                      value={privateKey}
                      onChange={(event) => changeKey(event.target.value)}
                      id="git-private-key"
                      name="secret"
                      aria-invalid={!!secretError}
                      aria-describedby={secretError ? id + '-secret-error' : undefined}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      rows={5}
                      autoComplete="off"
                      className="text-xs md:text-xs"
                    />
                    {secretError && (
                      <p id={id + '-secret-error'} role="alert" className="text-xs text-destructive">
                        {secretError}
                      </p>
                    )}
                    {keepKey && <span className="text-xs text-muted-foreground">{t('ui.gitops.keep')}</span>}
                  </div>
                  {!(canClear && clearPassphrase) && (
                    <PasswordInput
                      id="git-passphrase"
                      name="passphrase"
                      revealLabel="value"
                      label={t('ui.gitops.passphrase')}
                      placeholder={t(canClear ? 'ui.env.keepPassphrase' : 'ui.env.passphraseHint')}
                    />
                  )}
                  {canClear && (
                    <label className="grid-cols-[auto_1fr] items-center">
                      <Checkbox checked={clearPassphrase} onCheckedChange={setClearPassphrase} disabled={busy} />
                      {t('ui.gitops.clearPassphrase')}
                    </label>
                  )}
                </>
              ) : (
                <div className="grid gap-1.5">
                  <PasswordInput
                    id="git-secret"
                    name="secret"
                    revealLabel="value"
                    label={t(authLabels[auth])}
                    aria-invalid={!!secretError}
                    aria-describedby={secretError ? id + '-secret-error' : undefined}
                    placeholder={t(keepCredential ? 'ui.placeholders.keepCredential' : 'ui.placeholders.accessToken')}
                    onChange={() => {
                      if (save.error) save.reset()
                    }}
                  />
                  {secretError && (
                    <p id={id + '-secret-error'} role="alert" className="text-xs text-destructive">
                      {secretError}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </fieldset>
      </form>
    </StandardDialog>
  )
}
