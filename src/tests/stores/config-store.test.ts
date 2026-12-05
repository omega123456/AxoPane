import { beforeEach, vi } from 'vitest'
import { echoSavedConfig, ipc } from '@/tests/ipc-mock'
import { configFieldPatch, useConfigStore, type ConfigSnapshot } from '@/stores/config-store'
import { appConfig, configSnapshot } from '@/tests/utils/config-fixtures'

type PersistedSetting = {
  label: string
  persist: () => Promise<void>
  patch: Partial<ConfigSnapshot>
}

const RENAMED_FAVOURITES = { 'C:\\A': 'Work', '/Users/b': 'Bee' }

const PERSISTED_SETTINGS: PersistedSetting[] = [
  {
    label: 'favourites collapsed state',
    persist: () => useConfigStore.getState().setFavouritesCollapsed(true),
    patch: { favouritesCollapsed: true },
  },
  {
    label: 'update check interval',
    persist: () => useConfigStore.getState().setUpdateCheckInterval('5h'),
    patch: { updateCheckInterval: '5h' },
  },
  {
    label: 'date format',
    persist: () => useConfigStore.getState().setDateFormat('dme'),
    patch: { dateFormat: 'dme' },
  },
  {
    label: 'show-time toggle',
    persist: () => useConfigStore.getState().setShowTime(true),
    patch: { showTime: true },
  },
  {
    label: 'show-seconds toggle',
    persist: () => useConfigStore.getState().setShowSeconds(true),
    patch: { showSeconds: true },
  },
  {
    label: 'relative-dates toggle',
    persist: () => useConfigStore.getState().setRelativeDates(true),
    patch: { relativeDates: true },
  },
  {
    label: 'auto-folder-size toggle',
    persist: () => useConfigStore.getState().setAutoFolderSize(false),
    patch: { autoFolderSize: false },
  },
  {
    label: 'auto-expand-active-queue-toasts toggle',
    persist: () => useConfigStore.getState().setAutoExpandActiveQueueToasts(true),
    patch: { autoExpandActiveQueueToasts: true },
  },
]

beforeEach(() => {
  ipc.install()
  useConfigStore.getState().reset()
})

describe('config-store', () => {
  it('adds, deduplicates, reorders, removes, and persists favourites across path forms', async () => {
    const saveConfig = echoSavedConfig()
    const store = useConfigStore.getState()

    await store.addFavourite('C:\\Users\\Omega')
    await store.addFavourite('c:\\users\\omega')
    await store.addFavourite('/Users/Omega')
    await store.addFavourite('/Users/Other', 0)
    expect(useConfigStore.getState().favourites).toEqual([
      '/Users/Other',
      'C:\\Users\\Omega',
      '/Users/Omega',
    ])

    await store.reorderFavourite('/Users/Omega', 0)
    await store.removeFavourite('c:\\USERS\\OMEGA')
    expect(useConfigStore.getState().favourites).toEqual(['/Users/Omega', '/Users/Other'])
    expect(saveConfig).toHaveBeenCalled()
  })

  it('renames favourites, restores the folder name when blank, and drops names on removal', async () => {
    const saveConfig = echoSavedConfig()
    useConfigStore.setState({ favourites: ['C:\\A', '/Users/b'], renamingFavourite: 'C:\\A' })
    const store = useConfigStore.getState()

    await store.renameFavourite('C:\\A', '  Work  ')
    await store.renameFavourite('/Users/b', 'Bee')
    expect(useConfigStore.getState()).toMatchObject({
      favouriteNames: RENAMED_FAVOURITES,
      renamingFavourite: null,
    })
    expect(saveConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({
          favouriteNames: RENAMED_FAVOURITES,
        }),
      }),
    )

    saveConfig.mockClear()
    await store.renameFavourite('C:\\A', 'Work')
    await store.renameFavourite('C:\\Z', ' ')
    expect(saveConfig).not.toHaveBeenCalled()

    await store.renameFavourite('C:\\A', ' ')
    expect(useConfigStore.getState().favouriteNames).toEqual({ '/Users/b': 'Bee' })
    await store.removeFavourite('/Users/b')
    expect(useConfigStore.getState().favouriteNames).toEqual({})
  })

  it('inserts a forward-dragged favourite before the targeted row', async () => {
    echoSavedConfig()
    useConfigStore.setState({ favourites: ['C:\\A', 'C:\\B', 'C:\\C'] })
    const targetSlotIndex = 2
    await useConfigStore.getState().reorderFavourite('C:\\A', targetSlotIndex)
    expect(useConfigStore.getState().favourites).toEqual(['C:\\B', 'C:\\A', 'C:\\C'])
  })

  it('hydrates from an AppConfig', () => {
    useConfigStore.getState().hydrate(
      configSnapshot({
        theme: 'light',
        showHiddenFiles: true,
        dismissedEverythingBanner: true,
        dateFormat: 'dmy',
        relativeDates: true,
        autoFolderSize: false,
        autoExpandActiveQueueToasts: true,
        favourites: ['C:\\Users\\Omega'],
        favouritesCollapsed: true,
      }),
    )

    const state = useConfigStore.getState()
    expect(state.theme).toBe('light')
    expect(state.showHiddenFiles).toBe(true)
    expect(state.dismissedEverythingBanner).toBe(true)
    expect(state.dateFormat).toBe('dmy')
    expect(state.relativeDates).toBe(true)
    expect(state.autoFolderSize).toBe(false)
    expect(state.autoExpandActiveQueueToasts).toBe(true)
    expect(state.favourites).toEqual(['C:\\Users\\Omega'])
    expect(state.favouritesCollapsed).toBe(true)
  })

  it.each(PERSISTED_SETTINGS)('persists the $label through save_config', async (setting) => {
    const saveConfig = echoSavedConfig()

    await setting.persist()

    expect(useConfigStore.getState()).toMatchObject(setting.patch)
    expect(saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({ config: expect.objectContaining(setting.patch) }),
    )
  })

  it('hydrates the log level and applies + persists a new level', async () => {
    useConfigStore.getState().hydrate(configSnapshot({ theme: 'light', logLevel: 'warn' }))
    expect(useConfigStore.getState().logLevel).toBe('warn')

    const setLogLevel = vi.fn(() => undefined)
    ipc.override('set_log_level', setLogLevel)

    await useConfigStore.getState().setLogLevel('debug')

    expect(useConfigStore.getState().logLevel).toBe('debug')
    expect(setLogLevel).toHaveBeenCalledWith({ level: 'debug' })
  })

  it('persists the dismissed banner flag through save_config', () => {
    const saveConfig = echoSavedConfig()

    useConfigStore.getState().dismissEverythingBanner()

    expect(useConfigStore.getState().dismissedEverythingBanner).toBe(true)
    expect(saveConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({
          theme: 'system',
          showHiddenFiles: false,
          dismissedEverythingBanner: true,
          layout: expect.objectContaining(appConfig().layout),
        }),
      }),
    )
  })
})

describe('configFieldPatch', () => {
  it('builds a patch holding only the named field', () => {
    expect(configFieldPatch('showTime', true)).toEqual({ showTime: true })
    expect(configFieldPatch('theme', 'dark')).toEqual({ theme: 'dark' })
  })
})
