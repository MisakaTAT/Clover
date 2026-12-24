import { z } from 'zod'
import { imageRefLabel } from '@/shared/lib/docker-image-ref'
import type { Image, ImageOperation } from '@/types/app-bindings'
import { archiveFilePathSchema, safeFileNameSchema, trimmedRequiredString } from '@/shared/lib/form-zod'

export const imageArchiveFormSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('import'),
    path: archiveFilePathSchema('ui.validation.imageFile', 'ui.validation.imageArchive'),
  }),
  z.object({
    kind: z.literal('export'),
    image: z.string(),
    image_id: z.string(),
    file_name: safeFileNameSchema('ui.validation.exportFileName', 'ui.validation.fileNameInvalid'),
    directory: trimmedRequiredString('ui.validation.exportDirectory'),
  }),
])

export function exportRequest(image: Image): Extract<ImageOperation, { kind: 'export' }> {
  return {
    kind: 'export',
    image: imageRefLabel(image),
    image_id: image.id,
    file_name: buildDefaultExportFileName(image),
    directory: '',
  }
}

function buildDefaultExportFileName(image: Image) {
  const raw = image.tag !== '<none>' ? `${image.repository}_${image.tag}` : image.id.replace(/^sha256:/, 'image_')

  const safe = raw
    .split('')
    .map((char) => sanitizeFileChar(char))
    .join('')
    .replace(/\s+/g, '-')
    .replace(/_+/g, '_')
    .replace(/-+/g, '-')
    .replace(/^[-_.]+|[-_.]+$/g, '')

  return `${safe || 'image'}.tar`
}

function sanitizeFileChar(char: string) {
  if (!char) return ''
  const code = char.charCodeAt(0)
  if (code < 32) return '_'
  return /[<>:"/\\|?*]/.test(char) ? '_' : char
}
