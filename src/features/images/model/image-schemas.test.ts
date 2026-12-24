import { describe, expect, it } from 'vitest'
import { imageArchiveFormSchema } from '@/features/images/model/image-archive-schema'

const exportImage = { kind: 'export', image: 'web:latest', image_id: 'abc', directory: '/tmp' }

describe('export image', () => {
  it('rejects empty file names after trimming', () => {
    const result = imageArchiveFormSchema.safeParse({
      ...exportImage,
      file_name: '   ',
    })

    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe('ui.validation.exportFileName')
  })

  it('rejects invalid export file names', () => {
    const result = imageArchiveFormSchema.safeParse({
      ...exportImage,
      file_name: '../image.tar',
    })

    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe('ui.validation.fileNameInvalid')
  })
})

describe('import image', () => {
  it('accepts common docker archive file names', () => {
    const result = imageArchiveFormSchema.safeParse({
      kind: 'import',
      path: '/tmp/app-image.tar.gz',
    })

    expect(result.success).toBe(true)
  })

  it('rejects non-archive files', () => {
    const result = imageArchiveFormSchema.safeParse({
      kind: 'import',
      path: '/tmp/readme.txt',
    })

    expect(result.success).toBe(false)
    expect(result.error?.issues[0]?.message).toBe('ui.validation.imageArchive')
  })
})
