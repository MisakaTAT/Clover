// randomUUID requires a secure context. LAN HTTP deployments still have getRandomValues.
export function transferId() {
  return (
    crypto.randomUUID?.() ??
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
  )
}
