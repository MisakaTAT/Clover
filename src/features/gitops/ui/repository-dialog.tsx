import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, EyeOff, FileKey, GitBranch } from 'lucide-react'
import { toastAppError } from '@/shared/lib/errors'
import { qk } from '@/shared/api/query-keys'
import { commands, type GitRepositoryInput, type GitAuthType, type GitRepositorySummary } from '@/types/app-bindings'
import { useInvalidatingMutation } from '@/shared/api/use-invalidating-mutation'
import { FilterSelect } from '@/shared/components'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { Button } from '@/shared/ui/button'
import { Checkbox } from '@/shared/ui/checkbox'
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
  const [privateKey, setPrivateKey] = useState('')
  const [clearPassphrase, setClearPassphrase] = useState(false)
  function changeKey(key: string) {
    setPrivateKey(key)
    setClearPassphrase(false)
  }
  const [picking, setPicking] = useState(false)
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
            passphrase: String(fields.get('passphrase') ?? '') || null,
            clear_passphrase: canClear && clearPassphrase,
          }
          save.mutate(input)
        }}
      >
        <fieldset disabled={busy} className="grid gap-4 text-sm [&_label]:grid [&_label]:gap-1.5">
          <label>
            {t('ui.common.name')}
            <Input name="name" placeholder="prod-stacks" defaultValue={row?.name} required />
          </label>
          <label>
            {t('ui.gitops.url')}
            <Input
              name="url"
              defaultValue={row?.url}
              onChange={(event) => {
                setSameUrl(event.target.value.trim() === row?.url)
                setClearPassphrase(false)
              }}
              placeholder={auth === 'ssh_key' ? 'git@github.com:org/repo.git' : 'https://github.com/org/repo.git'}
              required
            />
            {auth === 'https_token' && (
              <span className="text-xs text-muted-foreground">{t('ui.gitops.tokenHint')}</span>
            )}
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
                <Input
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
                    <Textarea
                      value={privateKey}
                      onChange={(event) => changeKey(event.target.value)}
                      id="git-private-key"
                      name="secret"
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                      rows={5}
                      spellCheck={false}
                      autoComplete="off"
                      className="font-mono text-xs"
                    />
                    {keepKey && <span className="text-xs text-muted-foreground">{t('ui.gitops.keep')}</span>}
                  </div>
                  {!(canClear && clearPassphrase) && (
                    <CredentialInput
                      name="passphrase"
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
                <CredentialInput
                  name="secret"
                  label={t(authLabels[auth])}
                  placeholder={t(keepCredential ? 'ui.placeholders.keepCredential' : 'ui.placeholders.accessToken')}
                />
              )}
            </>
          )}
        </fieldset>
      </form>
    </StandardDialog>
  )
}

function CredentialInput({ name, label, placeholder }: { name: string; label: string; placeholder: string }) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  const toggle = t(visible ? 'ui.stacks.hide' : 'ui.stacks.show')
  return (
    <div className="grid gap-1.5">
      <label htmlFor={'git-' + name}>{label}</label>
      <div className="relative">
        <Input
          id={'git-' + name}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete="new-password"
          spellCheck={false}
          className="pr-8"
          placeholder={placeholder}
        />
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          title={toggle}
          aria-label={toggle}
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
          className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        >
          {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </Button>
      </div>
    </div>
  )
}
