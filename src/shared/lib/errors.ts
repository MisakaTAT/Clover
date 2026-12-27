import { openUrl } from '@tauri-apps/plugin-opener'
import i18n from '@/app/i18n'
import { toast } from '@/shared/components/toast'
import type { AppError } from '@/types/app-bindings'

export interface ResolvedAppError extends AppError {
  message: string
  action: string | null
}

const UNSTRUCTURED_ERROR_CODE = 'internal.error'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isAppError(value: unknown): value is AppError {
  return isObject(value) && typeof value.code === 'string' && typeof value.kind === 'string'
}

function errorTranslation(key: string, params?: AppError['params']) {
  if (!i18n.exists(key, { fallbackLng: false })) return undefined
  const text = String(i18n.t(key, { ...params, fallbackLng: false, defaultValue: '' }))
  return text.trim() && !text.includes('{{') ? text : undefined
}

function emptyError(fallbackMessage?: string): AppError {
  return {
    code: UNSTRUCTURED_ERROR_CODE,
    kind: 'internal',
    params: {},
    detail: fallbackMessage ?? null,
    retryable: false,
  }
}

export function normalizeAppError(error: unknown): AppError {
  if (isAppError(error)) {
    return {
      code: error.code,
      kind: error.kind,
      params: error.params ?? {},
      detail: error.detail ?? null,
      retryable: error.retryable ?? false,
    }
  }

  if (error instanceof Error) {
    const cause = 'cause' in error ? (error as Error & { cause?: unknown }).cause : undefined
    if (isAppError(cause)) return normalizeAppError(cause)
    return emptyError(error.message)
  }

  if (typeof error === 'string') return emptyError(error.trim() || undefined)

  if (isObject(error)) {
    if ('error' in error) return normalizeAppError(error.error)
    if (typeof error.message === 'string') return emptyError(error.message)
  }

  return emptyError()
}

export function resolveAppError(error: unknown, fallback?: string): ResolvedAppError {
  const normalized = normalizeAppError(error)
  const code = normalized.code.trim()
  const base = 'backend.errors.' + code
  const detail = normalized.detail?.trim() || null
  const reportedCode = code && code !== UNSTRUCTURED_ERROR_CODE ? code : undefined
  const message =
    errorTranslation(base + '.message', normalized.params) ??
    reportedCode ??
    fallback ??
    detail ??
    i18n.t('backend.errors.unknown.message')
  const action = errorTranslation(base + '.action', normalized.params) ?? null

  return {
    ...normalized,
    message,
    action,
    detail: detail === code ? null : detail,
  }
}

export function getErrorMessage(error: unknown, fallback?: string) {
  return resolveAppError(error, fallback).message
}

export function getErrorDescription(error: unknown, fallback?: string) {
  const resolved = resolveAppError(error, fallback)
  if (resolved.detail && resolved.detail !== resolved.message) return resolved.detail
  const action = resolved.action?.trim()
  return action && action !== resolved.message ? action : undefined
}

function describeError(resolved: ResolvedAppError) {
  const action = resolved.action?.trim()
  if (action) return action

  const detail = resolved.detail?.trim()
  if (detail && detail !== resolved.message) return detail

  return undefined
}

export function getErrorCode(error: unknown) {
  return normalizeAppError(error).code
}

export function hasErrorCode(error: unknown, ...codes: string[]) {
  return codes.includes(getErrorCode(error))
}

export function isPermissionRelatedError(error: unknown) {
  const normalized = normalizeAppError(error)
  return (
    normalized.kind === 'permission' ||
    normalized.kind === 'auth' ||
    normalized.code.startsWith('system.sudo_') ||
    normalized.code.startsWith('system.service_permission_')
  )
}

export function toastAppError(error: unknown, fallback?: string) {
  const resolved = resolveAppError(error, fallback)
  toast.error(resolved.message, { description: describeError(resolved) })
}

export function translateErrorCode(code: string): string {
  return errorTranslation('backend.errors.' + code.trim() + '.message') ?? code
}

export function formatAppError(resolved: Pick<ResolvedAppError, 'message' | 'detail'>, detail = resolved.detail) {
  const text = detail?.trim()
  return text && text !== resolved.message ? resolved.message + '\n' + text : resolved.message
}

export function openExternalUrl(url: string) {
  return openUrl(url).catch(toastAppError)
}
