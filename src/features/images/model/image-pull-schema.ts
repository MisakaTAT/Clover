import { z } from '@/shared/lib/zod'
import { trimmedRequiredString } from '@/shared/lib/form-zod'

export const imagePullFormSchema = z.object({
  image: trimmedRequiredString('ui.validation.imageRef'),
  platform: z.string().trim(),
})

export type ImagePullFormValues = z.infer<typeof imagePullFormSchema>

export const imagePullDefaultValues = (): ImagePullFormValues => ({ image: '', platform: '' })
