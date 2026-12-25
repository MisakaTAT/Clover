export function endpoint(host: string, port: string | number) {
  const address = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host
  return address + ':' + port
}

export function webEndpoint(address: string, secure: boolean) {
  return (secure ? 'https://' : 'http://') + address
}
