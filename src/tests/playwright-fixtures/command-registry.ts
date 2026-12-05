import type { IpcCommandMap } from '@/lib/types/ipc'
import { fixtures } from '../fixtures'
import { contextMenuFixtures } from './context-menu'
import { itemsSortReadyResponse } from './item-counts'
import { searchIndexCommandFixtures } from './search-index'
import { shellFixtures } from './shell'

export { resolveThumbnailFixtureBatch, thumbnailFixture } from './pane-views'

const registry: {
  [CommandName in keyof IpcCommandMap]: IpcCommandMap[CommandName]['response']
} = {
  ...fixtures,
  ...shellFixtures,
  ...searchIndexCommandFixtures,
  request_visible_item_counts: undefined,
  sort_active_items: itemsSortReadyResponse,
  load_native_menu: contextMenuFixtures.emptyNativeExtras,
}

export function getFixtureResponse<CommandName extends keyof IpcCommandMap>(command: CommandName) {
  if (!(command in registry)) {
    throw new Error(`[playwright] Unmocked Tauri IPC command: ${String(command)}`)
  }
  return structuredClone(registry[command])
}
