export const TEST_ROOT = 'C:\\root'
export const OMEGA_HOME = 'C:\\Users\\Omega'
export const PROJECTS_ROOT = 'D:\\projects'
export const LEFT_TAB_ID = 'left-1'

export const CURRENT_APP_VERSION = '0.1.0'
export const NEXT_APP_VERSION = '0.2.0'
export const APP_VERSION_LABEL = `AxoPane ${CURRENT_APP_VERSION}`

const WINDOWS_PATH_SEPARATOR = '\\'

export function windowsChildPath(parentPath: string, name: string) {
  return `${parentPath}${WINDOWS_PATH_SEPARATOR}${name}`
}
