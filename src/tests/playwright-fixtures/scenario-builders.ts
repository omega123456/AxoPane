import type { PlatformOs } from '@/lib/keymap'
import type { AppConfig, IpcCommandMap, IpcEventMap, SessionState } from '@/lib/types/ipc'
import { fixtures } from '@/tests/fixtures'
import { PROJECTS_ROOT } from '@/tests/utils/fixture-constants'
import { emptyQueueSnapshot } from './queue'
import { everythingAvailable } from './states'
import { searchIndexTogglesOn } from './search-index'
import { searchFavourites, searchRecentFolders } from './search'
import { stickyTreeChildrenByPath, stickyTreeListDir, stickyTreeSession } from './tree'
import type { TreeChildrenByPath } from './tree-states'
import type { ThumbnailFixture } from './pane-views'

export type CommandMap = Partial<{
  [CommandName in keyof IpcCommandMap]: IpcCommandMap[CommandName]['response']
}>

/** A message (thrown as an `Error`) or a typed rejection thrown as-is. */
export type ErrorMap = Partial<Record<keyof IpcCommandMap, string | { kind: string }>>
export type DelayMap = Partial<Record<keyof IpcCommandMap, number>>
export type EventMap = Partial<{
  [EventName in keyof IpcEventMap]: IpcEventMap[EventName][]
}>

export type PlaywrightScenario = {
  commands?: CommandMap
  commandErrors?: ErrorMap
  delaysMs?: DelayMap
  events?: EventMap
  treeChildrenByPath?: TreeChildrenByPath
  thumbnailFixture?: ThumbnailFixture
  // Forces the app's platform detection for this scenario regardless of the
  // host OS the Playwright run happens on. The native shell-extension menu
  // section only exists on Windows, so the native-menu scenarios pin
  // `'windows'` to stay deterministic on macOS CI/dev machines too.
  platform?: PlatformOs
}

export type ThemeName = 'light' | 'dark'

export type ThemedScenarios = Record<ThemeName, PlaywrightScenario>

export type ScenarioExtras = Omit<PlaywrightScenario, 'commands'>

type ThemedScenarioSpec = {
  base: ScenarioExtras
  commands: CommandMap
  config: Partial<AppConfig>
}

export const HELD_OPEN_DELAY_MS = 30_000
const ACCESS_DENIED_MESSAGE = 'Access is denied.'

declare global {
  interface Window {
    __PLAYWRIGHT_IPC_SCENARIO__?: PlaywrightScenario
  }
}

export const rootSession: SessionState = {
  activePane: 'left',
  leftPath: 'C:\\',
  rightPath: PROJECTS_ROOT,
}

export const lightConfig: AppConfig = { ...fixtures.load_config, theme: 'light' }

const darkConfig: AppConfig = { ...fixtures.load_config, theme: 'dark' }

const THEME_CONFIGS: Record<ThemeName, AppConfig> = { light: lightConfig, dark: darkConfig }

function scenarioForTheme(theme: ThemeName, spec: ThemedScenarioSpec): PlaywrightScenario {
  return {
    ...spec.base,
    commands: { load_config: { ...THEME_CONFIGS[theme], ...spec.config }, ...spec.commands },
  }
}

export function themedScenario(
  base: ScenarioExtras,
  commands: CommandMap,
  config: Partial<AppConfig> = {},
): ThemedScenarios {
  const spec = { base: base, commands: commands, config: config }
  return { light: scenarioForTheme('light', spec), dark: scenarioForTheme('dark', spec) }
}

export function zoomedScenario(
  base: ScenarioExtras,
  commands: CommandMap,
  layoutByTheme: Record<ThemeName, Partial<AppConfig['layout']>>,
): ThemedScenarios {
  const layoutFor = (theme: ThemeName) => ({
    ...THEME_CONFIGS[theme].layout,
    ...layoutByTheme[theme],
  })
  return {
    light: scenarioForTheme('light', {
      base: base,
      commands: commands,
      config: { layout: layoutFor('light') },
    }),
    dark: scenarioForTheme('dark', {
      base: base,
      commands: commands,
      config: { layout: layoutFor('dark') },
    }),
  }
}

export function permissionDeniedScenario(base: ScenarioExtras): ThemedScenarios {
  return themedScenario({ ...base, commandErrors: { list_dir: ACCESS_DENIED_MESSAGE } }, {})
}

export function searchScenario(
  commands: CommandMap,
  platform: PlatformOs,
  extra: Pick<PlaywrightScenario, 'commandErrors' | 'delaysMs'> = {},
): ThemedScenarios {
  const shared: CommandMap = {
    queue_snapshot: emptyQueueSnapshot,
    folder_size_index_status: everythingAvailable,
    load_session: { ...rootSession, recentFolders: searchRecentFolders },
    ...commands,
  }
  return themedScenario({ platform: platform, ...extra }, shared, { favourites: searchFavourites })
}

const macSearchSession = {
  activePane: 'left',
  leftPath: '/Users/alex',
  rightPath: '/Users/alex',
} as const

export function macSearchScenario(
  commands: CommandMap,
  extra: Pick<PlaywrightScenario, 'commandErrors' | 'delaysMs'> = {},
) {
  return searchScenario({ load_session: macSearchSession, ...commands }, 'macos', extra)
}

export function searchIndexScenario(
  config: Partial<AppConfig>,
  commands: CommandMap,
): ThemedScenarios {
  return themedScenario(
    { platform: 'macos' },
    { queue_snapshot: emptyQueueSnapshot, ...commands },
    { ...searchIndexTogglesOn, ...config },
  )
}

export function favouritesTreeScenario(config: Partial<AppConfig>): ThemedScenarios {
  return themedScenario(
    { treeChildrenByPath: stickyTreeChildrenByPath },
    {
      load_session: stickyTreeSession,
      list_dir: stickyTreeListDir,
      queue_snapshot: emptyQueueSnapshot,
    },
    config,
  )
}
