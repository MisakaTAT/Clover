import { LoadingState } from '@/shared/components/loading-state'
import type { RunContainer } from '@/types/app-bindings'
import { runFormFromSpec } from '@/features/containers/lib/container-workbench'
import { Switch } from '@/shared/ui/switch'
import { useCallback, useEffect, useId, useMemo } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { Controller, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Box, Play } from 'lucide-react'
import { useImages } from '@/features/images/api/use-images'
import { useNetworks } from '@/features/networks/api/use-networks'
import {
  runContainerFormDefaultValues,
  runContainerFormSchema,
  runFormValuesToBuildArgs,
  type RunContainerFormValues,
} from '@/features/containers/model/run-container-schema'
import { buildRunParamsFromForm } from '@/features/containers/lib/docker-run-cli'
import { listSelectableImageRefs } from '@/shared/lib/docker-image-ref'
import { FormFieldRow } from '@/shared/components/form-field'
import { StandardDialog } from '@/shared/components/standard-dialog'
import { createToastFormSubmit } from '@/shared/lib/form-error-toast'
import { Button } from '@/shared/ui/button'
import { FieldGroup } from '@/shared/ui/field'
import { Input } from '@/shared/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/shared/ui/select'
import { cn } from '@/shared/lib/utils'
import { PullProgress } from '@/features/containers/ui/run-container/pull-progress'
import { useRunContainerFlow } from '@/features/containers/ui/run-container/use-run-container'
import { toastAppError } from '@/shared/lib/errors'

import { SECTION_SHELL, SECTION_TITLE, CHECK_ROW } from '@/features/containers/ui/run-container/form-styles'
import { SectionHint, CheckRow, FormSection } from '@/features/containers/ui/run-container/form-editors'

import { NetworkAndMountFields } from '@/features/containers/ui/run-container/network-and-mount-fields'
import { CommandAndEnvFields } from '@/features/containers/ui/run-container/command-and-env-fields'
import { RuntimeFields } from '@/features/containers/ui/run-container/runtime-fields'

type RunContainerDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  envId: string
  initialImage?: string
  onSuccess?: (id: string) => void
} & (
  | { mode?: 'create'; initialSpec?: never; containerId?: never }
  | { mode: 'recreate' | 'duplicate'; initialSpec: RunContainer; containerId: string }
)

export default function RunContainerDialog({
  open,
  onOpenChange,
  envId,
  onSuccess,
  initialImage,
  mode = 'create',
  initialSpec,
  containerId,
}: RunContainerDialogProps) {
  const { t } = useTranslation()
  const modeTitle =
    mode === 'recreate' ? t('ui.workbench.recreate') : mode === 'duplicate' ? t('ui.workbench.duplicate') : null
  const imagesQuery = useImages(envId, open)
  const networksQuery = useNetworks(envId, open)
  const images = useMemo(() => imagesQuery.data ?? [], [imagesQuery.data])
  const networks = networksQuery.data ?? []
  const imagesLoading = imagesQuery.isPending
  const networksLoading = networksQuery.isPending
  const imageDatalistId = useId()

  const form = useForm<RunContainerFormValues>({
    resolver: zodResolver(runContainerFormSchema),
    defaultValues: runContainerFormDefaultValues,
    mode: 'onSubmit',
  })

  const {
    control,
    getValues,
    setValue,
    formState: { errors },
    reset: resetForm,
  } = form

  const imageInvalid = !!errors.image
  const handleSuccess = useCallback(
    (id: string) => {
      onSuccess?.(id)
      onOpenChange(false)
    },
    [onSuccess, onOpenChange]
  )

  const flow = useRunContainerFlow(envId, handleSuccess, mode === 'recreate' ? containerId : undefined)

  useEffect(() => {
    if (!open) return
    flow.reset()
    resetForm(
      initialSpec
        ? runFormFromSpec(initialSpec, mode === 'duplicate')
        : {
            ...runContainerFormDefaultValues,
            image: initialImage ?? '',
            imageManualInput: initialImage?.startsWith('sha256:') ?? false,
          }
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, envId, initialSpec, initialImage, mode])

  useEffect(() => {
    if (imagesQuery.error) toastAppError(imagesQuery.error, t('ui.run.loadImagesFailed'))
  }, [t, imagesQuery.error])

  useEffect(() => {
    if (networksQuery.error) toastAppError(networksQuery.error, t('ui.run.loadNetworksFailed'))
  }, [t, networksQuery.error])

  const imageOptions = useMemo(() => listSelectableImageRefs(images), [images])

  const onSubmit = useCallback(
    (data: RunContainerFormValues) => {
      try {
        const params = buildRunParamsFromForm(runFormValuesToBuildArgs(data))
        flow.submit({ ...initialSpec, ...params }, data.forcePull, images)
      } catch (e) {
        toastAppError(e)
      }
    },
    [flow, images, initialSpec]
  )

  const submitWithToast = createToastFormSubmit(
    form,
    async (values) => {
      onSubmit(values)
    },
    t('ui.run.submitFailed')
  )

  const progressSteps = [
    {
      status: flow.imageStep,
      title: flow.imageStepTitle || t('ui.run.imageStep'),
      detail: flow.imageStepDetail || undefined,
    },
    {
      status: flow.runStep,
      title: modeTitle ?? t('ui.run.createStep'),
      detail: flow.runStep === 'active' && mode !== 'recreate' ? t('ui.run.createStepDetail') : undefined,
    },
  ]

  const showForm = flow.phase === 'form'
  const disableClose = flow.phase === 'progress' && flow.isStepActive

  return (
    <StandardDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
      }}
      title={modeTitle ?? t('ui.run.title')}
      icon={Box}
      widthClassName="w-[680px]"
      disableClose={disableClose}
      showCloseButton={showForm}
      headerActions={
        showForm ? null : (
          <Button
            type="button"
            variant="ghost"
            className="text-muted-foreground"
            disabled={flow.runStep === 'active'}
            onClick={() => void flow.handleBackFromProgress()}
          >
            {flow.imageStep === 'active' ? t('ui.run.abortPull') : t('ui.run.backToEdit')}
          </Button>
        )
      }
      footer={
        showForm ? (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('ui.common.cancel')}
            </Button>
            <Button type="submit" form="run-container-builder-form" className="gap-1.5" disabled={imagesLoading}>
              <Play />
              {modeTitle ?? t('ui.run.run')}
            </Button>
          </div>
        ) : null
      }
    >
      {showForm ? (
        <form id="run-container-builder-form" className="space-y-7" onSubmit={submitWithToast} noValidate>
          <FieldGroup>
            {mode !== 'create' && (
              <p className="rounded-lg border bg-muted p-3 text-sm">
                {mode === 'recreate' ? t('ui.workbench.rollback') : t('ui.workbench.duplicateHint')}
              </p>
            )}
            {/* 基础：名称 + 镜像 */}
            <Controller
              control={control}
              name="name"
              render={({ field, fieldState }) => (
                <FormFieldRow
                  label={t('ui.run.containerName')}
                  htmlFor="run-ctr-name"
                  required
                  invalid={fieldState.invalid}
                  description={<SectionHint>{t('ui.run.nameHint')}</SectionHint>}
                >
                  <Input
                    id="run-ctr-name"
                    {...field}
                    placeholder={t('ui.run.namePlaceholder')}
                    aria-invalid={fieldState.invalid}
                  />
                </FormFieldRow>
              )}
            />

            <Controller
              control={control}
              name="imageManualInput"
              render={({ field: manualField }) => (
                <Controller
                  control={control}
                  name="image"
                  render={({ field: imageField, fieldState }) => (
                    <FormFieldRow
                      label={t('ui.run.image')}
                      required
                      invalid={fieldState.invalid || imageInvalid}
                      variant="title"
                      className={SECTION_SHELL}
                      contentClassName="gap-2"
                      labelClassName={cn(SECTION_TITLE, fieldState.invalid || imageInvalid ? 'text-destructive' : null)}
                      description={
                        manualField.value ? (
                          <SectionHint>{t('ui.run.imageHint')}</SectionHint>
                        ) : !imagesLoading && imageOptions.length === 0 ? (
                          <SectionHint>{t('ui.run.imageEmptyHint')}</SectionHint>
                        ) : undefined
                      }
                    >
                      <div className="flex items-center gap-2">
                        <Select
                          value={manualField.value ? 'manual' : 'list'}
                          onValueChange={(v) => {
                            const nextManual = v === 'manual'
                            manualField.onChange(nextManual)
                            if (nextManual) return
                            const cur = getValues('image')
                            if (cur && !imageOptions.includes(cur)) setValue('image', '')
                          }}
                          disabled={imagesLoading}
                        >
                          <SelectTrigger aria-invalid={fieldState.invalid || imageInvalid} className="w-32 shrink-0">
                            <SelectValue>
                              {(v) =>
                                v === 'manual'
                                  ? t('ui.run.imageModeManual')
                                  : v === 'list'
                                    ? t('ui.run.imageModeList')
                                    : v
                              }
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent align="start">
                            <SelectItem value="manual">{t('ui.run.imageModeManual')}</SelectItem>
                            <SelectItem value="list" disabled={imageOptions.length === 0}>
                              {t('ui.run.imageModeList')}
                            </SelectItem>
                          </SelectContent>
                        </Select>

                        {imagesLoading ? (
                          <LoadingState compact label={t('ui.run.imageLoadingPlaceholder')} className="h-8" />
                        ) : manualField.value ? (
                          <>
                            <Input
                              {...imageField}
                              list={imageDatalistId}
                              placeholder={t('ui.run.imagePlaceholder')}
                              autoComplete="off"
                              aria-invalid={fieldState.invalid}
                              className="min-w-0 flex-1"
                            />
                            <datalist id={imageDatalistId}>
                              {imageOptions.map((ref) => (
                                <option key={ref} value={ref} />
                              ))}
                            </datalist>
                          </>
                        ) : (
                          <Select
                            value={
                              imageField.value && imageOptions.includes(imageField.value) ? imageField.value : undefined
                            }
                            onValueChange={imageField.onChange}
                            disabled={imageOptions.length === 0}
                          >
                            <SelectTrigger aria-invalid={fieldState.invalid} className="min-w-0 flex-1">
                              <SelectValue
                                placeholder={
                                  imageOptions.length === 0 ? t('ui.run.noLocalImages') : t('ui.run.selectImage')
                                }
                              />
                            </SelectTrigger>
                            <SelectContent align="start">
                              {imageOptions.map((ref) => (
                                <SelectItem key={ref} value={ref}>
                                  {ref}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </div>
                    </FormFieldRow>
                  )}
                />
              )}
            />
            <FormSection>
              <Controller
                control={control}
                name="forcePull"
                render={({ field }) => (
                  <>
                    {mode === 'recreate' ? (
                      <label className={CHECK_ROW}>
                        <Switch checked={field.value} onCheckedChange={field.onChange} />
                        {t('ui.workbench.pull')}
                      </label>
                    ) : (
                      <CheckRow checked={field.value} onCheckedChange={field.onChange}>
                        {t('ui.run.alwaysPull')}
                      </CheckRow>
                    )}
                    {mode !== 'recreate' && <SectionHint>{t('ui.run.alwaysPullHint')}</SectionHint>}
                  </>
                )}
              />
            </FormSection>

            <NetworkAndMountFields form={form} networks={networks} networksLoading={networksLoading} />
            <CommandAndEnvFields form={form} />
            <RuntimeFields form={form} />
          </FieldGroup>
        </form>
      ) : (
        <PullProgress
          steps={progressSteps}
          pullProgress={flow.pullProgress}
          showPullProgress={flow.showPullProgress}
          error={flow.progressError}
        />
      )}
    </StandardDialog>
  )
}
