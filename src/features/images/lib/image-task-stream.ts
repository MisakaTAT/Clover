import { Channel } from '@tauri-apps/api/core'
import {
  commands,
  type AppError,
  type ImageOperation,
  type ImageUpdateCheckResult,
  type ImageTransferProgress,
  type ImagePullProgress,
  type ImageTaskFrame,
} from '@/types/app-bindings'

interface StreamCallbacks {
  onChecking?: (count: number) => void
  onChecked?: (results: ImageUpdateCheckResult[]) => void
  onStreamId: (id: string) => void
  onProgress: (progress: ImagePullProgress) => void
  onTransfer?: (progress: ImageTransferProgress) => void
  onOutput?: (text: string) => void
}

export async function streamImageTask(envId: string, operation: ImageOperation, callbacks: StreamCallbacks) {
  // A fast operation can send its last frame before the start command returns.
  let finish!: (error: AppError | null) => void
  const done = new Promise<AppError | null>((resolve) => {
    finish = resolve
  })
  let finished = false
  const output = new Channel<ImageTaskFrame>((frame) => {
    if (finished) return
    switch (frame.type) {
      case 'checking':
        callbacks.onChecking?.(frame.payload)
        break
      case 'checked':
        callbacks.onChecked?.(frame.payload)
        break
      case 'progress':
        callbacks.onProgress(frame.payload)
        break
      case 'transfer':
        callbacks.onTransfer?.(frame.payload)
        break
      case 'output':
        callbacks.onOutput?.(frame.payload)
        break
      case 'done':
        finished = true
        finish(frame.payload ?? null)
        break
    }
  })
  const id = await commands.startImageTask(envId, operation, output)
  if (!finished) callbacks.onStreamId(id)
  const error = await done
  if (error) throw error
}
