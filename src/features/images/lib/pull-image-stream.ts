import {
  commands,
  type PullFrame,
  type AppError,
  type ImagePullDone,
  type ImagePullProgress,
} from '@/types/app-bindings'
import { Channel } from '@tauri-apps/api/core'

interface PullImageOptions {
  platform?: string
  onStreamId?: (streamId: string) => void
}

interface PullImageCallbacks {
  onProgress: (progress: ImagePullProgress) => void
  onDone?: (result: ImagePullDone) => void
}

export async function pullImage(
  envId: string,
  image: string,
  callbacks: PullImageCallbacks,
  options?: PullImageOptions
): Promise<ImagePullDone> {
  let resolveDone!: (value: ImagePullDone) => void
  const done = new Promise<ImagePullDone>((resolve) => {
    resolveDone = resolve
  })
  const output = new Channel<PullFrame>((frame) => {
    if (frame.type === 'progress') callbacks.onProgress(frame.payload)
    else resolveDone(frame.payload)
  })
  const streamId = await commands.startImagePull(envId, image, output, options?.platform || null)
  options?.onStreamId?.(streamId)
  const result = await done
  callbacks.onDone?.(result)
  if (!result.success) {
    throw (
      result.error ??
      ({
        code: 'image.pull_failed',
        kind: 'unavailable' as const,
        params: {},
        detail: result.final_status ?? null,
        retryable: false,
      } satisfies AppError)
    )
  }

  return result
}
