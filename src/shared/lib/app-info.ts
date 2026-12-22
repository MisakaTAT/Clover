import { getName, getVersion } from '@tauri-apps/api/app'

export const APP_NAME = 'Clover'
export const REPOSITORY_URL = 'https://github.com/MisakaTAT/ShipyardX'

export async function getAppInfo() {
  const [name, version] = await Promise.all([getName(), getVersion()])
  return { name, version }
}
