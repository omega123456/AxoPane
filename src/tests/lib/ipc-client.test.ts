import { afterEach, beforeEach, vi } from 'vitest'
import { waitFor } from '@testing-library/react'
import { ipc, captureFrontendLog, echoSavedConfig, echoSavedSession } from '@/tests/ipc-mock'
import { invokeCommand, subscribeToEvent } from '@/lib/ipc/client'
import {
  cancelSize,
  cancelSizes,
  ejectVolume,
  folderSizeIndexStatus,
  getInitialShell,
  listDir,
  listVolumes,
  loadConfig,
  loadSession,
  openPath,
  requestFolderSize,
  requestFolderSizes,
  requestVisibleItemCounts,
  requestThumbnails,
  cancelThumbnails,
  saveConfig,
  saveSession,
  sortActiveItems,
  setTabWatch,
} from '@/lib/ipc/commands'
import {
  onDirPatch,
  onItemCountState,
  onQueueConflict,
  onQueueProgress,
  onSizeState,
  onVolumesChanged,
  onWatchError,
  onThumbnailState,
} from '@/lib/ipc/events'
import { invokePlaywrightCommand, listenPlaywrightEvent } from '@/lib/ipc/playwright-ipc-mock'
import type { DirPatchEvent, ListDirRequest } from '@/lib/types/ipc'
import type { PlaywrightScenario } from '@/tests/playwright-fixtures'
import { appConfig } from '@/tests/utils/config-fixtures'
import { LEFT_TAB_ID } from '@/tests/utils/fixture-constants'
import { volumeInfo } from '@/tests/utils/volume-fixtures'

const LIST_REQUEST: ListDirRequest = {
  path: 'C:\\x',
  sortKey: 'name',
  sortDirection: 'asc',
  filter: '',
  showHidden: false,
  includeItemCounts: true,
}

const WATCH_TARGET = { tabId: 't', ...LIST_REQUEST }

const EMPTY_WATCH_PATCH: DirPatchEvent = {
  tabId: 't',
  path: 'p',
  reason: 'watch',
  changed: [],
  removed: [],
}

function setPlaywrightScenario(scenario: PlaywrightScenario) {
  window.__PLAYWRIGHT_IPC_SCENARIO__ = scenario
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ipc client + command wrappers (Tauri IPC bridge)', () => {
  it('invokes commands through the global bridge', async () => {
    await expect(getInitialShell()).resolves.toHaveProperty('panes')
    await expect(listVolumes()).resolves.toBeInstanceOf(Array)
    await expect(ejectVolume({ mountRoot: 'E:\\' })).resolves.toHaveProperty('handled')
    await expect(folderSizeIndexStatus()).resolves.toHaveProperty('backend', 'everything')
    await expect(loadConfig()).resolves.toHaveProperty('theme')
    await expect(loadSession()).resolves.toHaveProperty('activePane')
  })

  it('passes payloads for listing and size cancellation commands', async () => {
    ipc.override('list_dir', (payload) => ({ path: payload.path, entries: [] }))
    await expect(listDir(LIST_REQUEST)).resolves.toEqual({ path: 'C:\\x', entries: [] })

    ipc.override('cancel_size', (payload) => ({ cancelled: payload.path === 'C:\\x' }))
    await expect(cancelSize('C:\\x')).resolves.toEqual({ cancelled: true })

    ipc.override('cancel_sizes', (payload) => ({ cancelled: payload.paths.length }))
    await expect(cancelSizes(['C:\\x', 'C:\\y'])).resolves.toEqual({ cancelled: 2 })
  })

  it('passes payloads for size, item-count, open, and thumbnail commands', async () => {
    const itemCountRequestId = 3
    ipc.override('request_thumbnails', (payload) => ({
      revision: payload.revision,
      acceptedCount: payload.candidates.length,
    }))
    await expect(requestFolderSize({ path: 'C:\\x' })).resolves.toBeUndefined()
    await expect(requestFolderSizes({ paths: ['C:\\x'] })).resolves.toBeUndefined()
    await expect(
      requestVisibleItemCounts({
        context: {
          paneId: 'left',
          tabId: LEFT_TAB_ID,
          requestId: itemCountRequestId,
          path: 'C:\\x',
        },
        paths: ['C:\\x\\Alpha'],
      }),
    ).resolves.toBeUndefined()
    await expect(openPath({ path: 'C:\\x' })).resolves.toBeUndefined()
    await expect(
      requestThumbnails({
        paneId: 'left',
        tabId: 'tab-1',
        path: 'C:\\x',
        generation: 1,
        revision: 1,
        candidates: [],
      }),
    ).resolves.toEqual({ revision: 1, acceptedCount: 0 })
    await expect(
      cancelThumbnails({ paneId: 'left', tabId: 'tab-1', path: 'C:\\x', generation: 1 }),
    ).resolves.toBeUndefined()
  })

  it('passes payloads for tab watch commands', async () => {
    const seedRequestId = 9
    let lastSetTabWatchPayload: unknown
    ipc.override('set_tab_watch', (payload) => {
      lastSetTabWatchPayload = payload
      return undefined
    })

    await expect(setTabWatch(null)).resolves.toBeUndefined()
    expect(lastSetTabWatchPayload).toEqual({
      target: null,
      seedReference: undefined,
      entries: undefined,
    })

    await expect(
      setTabWatch(WATCH_TARGET, [], { tabId: 't', requestId: seedRequestId, path: 'C:\\x' }),
    ).resolves.toBeUndefined()
    expect(lastSetTabWatchPayload).toEqual({
      target: WATCH_TARGET,
      seedReference: { tabId: 't', requestId: seedRequestId, path: 'C:\\x' },
      entries: [],
    })
  })

  it('passes payloads for sort, config, and session commands', async () => {
    const sortRequestId = 4
    echoSavedConfig()
    await expect(
      sortActiveItems({
        context: { paneId: 'left', tabId: LEFT_TAB_ID, requestId: sortRequestId, path: 'C:\\x' },
        sortDirection: 'desc',
        filter: '',
        showHidden: false,
      }),
    ).resolves.toEqual({
      kind: 'ready',
      context: { paneId: 'left', tabId: 'left-tab-1', requestId: 1, path: 'C:\\Users\\Omega' },
      path: 'C:\\Users\\Omega',
      entries: [],
    })

    await expect(
      saveConfig(appConfig({ theme: 'light', showHiddenFiles: true })),
    ).resolves.toHaveProperty('theme', 'light')

    echoSavedSession()
    await expect(
      saveSession({ activePane: 'left', leftPath: 'a', rightPath: 'b' }),
    ).resolves.toHaveProperty('activePane', 'left')
  })

  it('logs and rethrows when a command fails', async () => {
    const frontendLog = captureFrontendLog()
    ipc.override('list_dir', () => {
      throw new Error('boom')
    })

    await expect(listDir(LIST_REQUEST)).rejects.toThrow('boom')
    await waitFor(() =>
      expect(frontendLog).toHaveBeenCalledWith(
        expect.objectContaining({ level: 'error', message: 'ipc ✗ list_dir' }),
      ),
    )
  })

  it('subscribes through the global bridge and cleans up listeners', async () => {
    const handler = vi.fn()
    const unlisten = await subscribeToEvent('dir://patch', handler)
    ipc.emit('dir://patch', EMPTY_WATCH_PATCH)
    expect(handler.mock.calls).toEqual([[EMPTY_WATCH_PATCH]])
    unlisten()
    ipc.emit('dir://patch', EMPTY_WATCH_PATCH)
    expect(handler.mock.calls).toEqual([[EMPTY_WATCH_PATCH]])
  })

  it('exposes typed event subscription helpers', async () => {
    const handlers = [
      await onDirPatch(vi.fn()),
      await onItemCountState(vi.fn()),
      await onSizeState(vi.fn()),
      await onVolumesChanged(vi.fn()),
      await onQueueProgress(vi.fn()),
      await onQueueConflict(vi.fn()),
      await onWatchError(vi.fn()),
      await onThumbnailState(vi.fn()),
    ]
    for (const unlisten of handlers) {
      expect(typeof unlisten).toBe('function')
      unlisten()
    }
  })
})

describe('ipc client (Playwright web build fallback)', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    vi.stubGlobal('__TAURI_IPC__', undefined)
    vi.stubEnv('VITE_PLAYWRIGHT', 'true')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('routes invoke through the playwright mock', async () => {
    await expect(invokeCommand({ command: 'list_volumes' })).resolves.toBeInstanceOf(Array)
  })

  it('routes subscribe through the playwright mock', async () => {
    const handler = vi.fn()
    const unlisten = await subscribeToEvent('size://state', handler)
    expect(typeof unlisten).toBe('function')
    unlisten()
  })
})

describe('playwright ipc mock module', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, '__PLAYWRIGHT_IPC_SCENARIO__')
  })

  it('returns fixture responses and manages listeners', async () => {
    await expect(invokePlaywrightCommand('list_volumes', undefined)).resolves.toBeInstanceOf(Array)
    const handler = vi.fn()
    const unlisten = await listenPlaywrightEvent('dir://patch', handler)
    unlisten()
    expect(handler).not.toHaveBeenCalled()
  })

  it('uses scenario command overrides, command errors, and async delays', async () => {
    const overriddenVolumes = [
      volumeInfo({
        mountRoot: 'Z:\\',
        label: 'Archive',
        totalBytes: 100,
        freeBytes: 25,
        isNetwork: true,
      }),
    ]
    setPlaywrightScenario({
      commands: { list_volumes: overriddenVolumes },
      commandErrors: { open_path: 'Cannot open this file' },
      delaysMs: { list_volumes: 1 },
    })

    await expect(invokePlaywrightCommand('list_volumes', undefined)).resolves.toEqual(
      overriddenVolumes,
    )
    await expect(invokePlaywrightCommand('open_path', { path: 'C:\\blocked.txt' })).rejects.toThrow(
      'Cannot open this file',
    )
  })

  it('replays scripted scenario events to all current listeners', async () => {
    setPlaywrightScenario({
      events: {
        'size://state': [
          [
            {
              path: 'C:\\folder',
              state: 'ready',
              source: 'manual',
              sizeBytes: 42,
            },
          ],
        ],
      },
    })
    const first = vi.fn()
    const second = vi.fn()

    const unlistenFirst = await listenPlaywrightEvent('size://state', first)
    const unlistenSecond = await listenPlaywrightEvent('size://state', second)

    await waitFor(() => expect(first).toHaveBeenCalled())
    expect(second).toHaveBeenCalled()

    unlistenFirst()
    unlistenSecond()
  })
})
