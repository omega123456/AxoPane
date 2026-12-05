import { beforeEach, describe, expect, it } from 'vitest'
import { buildAppConfig, defaultAppConfig, hydrateAppConfig, isLogLevel } from '@/lib/app-config'
import { useConfigStore } from '@/stores/config-store'
import { useLayoutStore } from '@/stores/layout-store'
import type { AppConfig } from '@/lib/types/ipc'
import { resetAppStores } from '@/tests/utils/stores'

function baseConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...defaultAppConfig(), ...overrides }
}

function legacyConfig(overrides: Record<string, unknown>): AppConfig {
  const raw: Record<string, unknown> = { ...defaultAppConfig(), ...overrides }
  // Persisted JSON from older versions can omit fields or hold legacy enum values.
  return raw as unknown as AppConfig
}

function legacyConfigWithout(omittedKeys: Array<keyof AppConfig>): AppConfig {
  return legacyConfig(Object.fromEntries(omittedKeys.map((key) => [key, undefined])))
}

beforeEach(() => {
  resetAppStores()
})

describe('app-config favourites', () => {
  it('defaults and migrates favourites to an empty list', () => {
    expect(defaultAppConfig().favourites).toEqual([])
    hydrateAppConfig(legacyConfigWithout(['favourites']))
    expect(useConfigStore.getState().favourites).toEqual([])
  })

  it('defaults the favourites collapsed state to open and round-trips it', () => {
    expect(defaultAppConfig().favouritesCollapsed).toBe(false)
    hydrateAppConfig(legacyConfigWithout(['favouritesCollapsed']))
    expect(useConfigStore.getState().favouritesCollapsed).toBe(false)
    hydrateAppConfig(baseConfig({ favouritesCollapsed: true }))
    expect(buildAppConfig().favouritesCollapsed).toBe(true)
  })

  it('defaults favourite names to none and round-trips them', () => {
    expect(defaultAppConfig().favouriteNames).toEqual({})
    hydrateAppConfig(legacyConfigWithout(['favouriteNames']))
    expect(useConfigStore.getState().favouriteNames).toEqual({})
    hydrateAppConfig(baseConfig({ favouriteNames: { 'D:\\projects': 'Code' } }))
    expect(buildAppConfig().favouriteNames).toEqual({ 'D:\\projects': 'Code' })
  })

  it('round-trips favourites through the config store', () => {
    hydrateAppConfig(baseConfig({ favourites: ['C:\\Users\\Omega', '/Users/omega'] }))
    expect(buildAppConfig().favourites).toEqual(['C:\\Users\\Omega', '/Users/omega'])
  })
})

describe('app-config log level', () => {
  it('defaults the log level to info', () => {
    expect(defaultAppConfig().logLevel).toBe('info')
  })

  it('recognises valid log levels and rejects others', () => {
    for (const level of ['error', 'warn', 'info', 'debug', 'trace']) {
      expect(isLogLevel(level)).toBe(true)
    }
    expect(isLogLevel('verbose')).toBe(false)
    expect(isLogLevel('')).toBe(false)
  })

  it('hydrates a valid log level into the config store', () => {
    hydrateAppConfig(baseConfig({ logLevel: 'debug' }))
    expect(useConfigStore.getState().logLevel).toBe('debug')
  })

  it('falls back to info for an invalid persisted log level', () => {
    hydrateAppConfig(legacyConfig({ logLevel: 'loud' }))
    expect(useConfigStore.getState().logLevel).toBe('info')
  })

  it('round-trips the log level through buildAppConfig', () => {
    hydrateAppConfig(baseConfig({ logLevel: 'trace' }))
    expect(buildAppConfig().logLevel).toBe('trace')
  })
})

describe('app-config default tab view', () => {
  it('defaults the configured tab view to details', () => {
    expect(defaultAppConfig().layout.defaultViewMode).toBe('details')
  })

  it('hydrates valid values and falls back for invalid or missing values', () => {
    hydrateAppConfig(
      baseConfig({ layout: { ...defaultAppConfig().layout, defaultViewMode: 'icons' } }),
    )
    expect(useLayoutStore.getState().defaultViewMode).toBe('icons')

    hydrateAppConfig(
      legacyConfig({
        layout: { ...defaultAppConfig().layout, defaultViewMode: 'legacy' },
      }),
    )
    expect(useLayoutStore.getState().defaultViewMode).toBe('details')

    hydrateAppConfig(
      legacyConfig({ layout: { ...defaultAppConfig().layout, defaultViewMode: undefined } }),
    )
    expect(useLayoutStore.getState().defaultViewMode).toBe('details')
  })

  it('round-trips the hydrated default tab view', () => {
    hydrateAppConfig(
      baseConfig({ layout: { ...defaultAppConfig().layout, defaultViewMode: 'thumbnails' } }),
    )
    expect(buildAppConfig().layout.defaultViewMode).toBe('thumbnails')
  })
})

describe('app-config date display', () => {
  it('defaults the date format, time, seconds, and relative toggles', () => {
    expect(defaultAppConfig().dateFormat).toBe('ymd')
    expect(defaultAppConfig().showTime).toBe(false)
    expect(defaultAppConfig().showSeconds).toBe(false)
    expect(defaultAppConfig().relativeDates).toBe(false)
    expect(defaultAppConfig().autoExpandActiveQueueToasts).toBe(false)
  })

  it('hydrates date format, time, seconds, relative toggles, and queue toast expansion into the store', () => {
    hydrateAppConfig(
      baseConfig({
        dateFormat: 'med',
        showTime: true,
        showSeconds: true,
        relativeDates: true,
        autoExpandActiveQueueToasts: true,
      }),
    )
    expect(useConfigStore.getState().dateFormat).toBe('med')
    expect(useConfigStore.getState().showTime).toBe(true)
    expect(useConfigStore.getState().showSeconds).toBe(true)
    expect(useConfigStore.getState().relativeDates).toBe(true)
    expect(useConfigStore.getState().autoExpandActiveQueueToasts).toBe(true)
  })

  it('falls back to the default for an invalid persisted date format', () => {
    hydrateAppConfig(legacyConfig({ dateFormat: 'iso8601' }))
    expect(useConfigStore.getState().dateFormat).toBe('ymd')
  })

  it('migrates a legacy combined format (e.g. dmy_his) into format + showTime + showSeconds', () => {
    hydrateAppConfig(
      legacyConfig({
        dateFormat: 'dmy_his',
        showTime: false,
        showSeconds: false,
      }),
    )
    expect(useConfigStore.getState().dateFormat).toBe('dmy')
    expect(useConfigStore.getState().showTime).toBe(true)
    expect(useConfigStore.getState().showSeconds).toBe(true)
  })

  it('treats missing time, seconds, and relative toggles as disabled', () => {
    hydrateAppConfig(
      legacyConfigWithout([
        'showTime',
        'showSeconds',
        'relativeDates',
        'autoExpandActiveQueueToasts',
      ]),
    )
    expect(useConfigStore.getState().showTime).toBe(false)
    expect(useConfigStore.getState().showSeconds).toBe(false)
    expect(useConfigStore.getState().relativeDates).toBe(false)
    expect(useConfigStore.getState().autoExpandActiveQueueToasts).toBe(false)
  })

  it('round-trips the date settings through buildAppConfig', () => {
    hydrateAppConfig(
      baseConfig({
        dateFormat: 'dme',
        showTime: true,
        showSeconds: true,
        relativeDates: true,
        autoExpandActiveQueueToasts: true,
      }),
    )
    expect(buildAppConfig().dateFormat).toBe('dme')
    expect(buildAppConfig().showTime).toBe(true)
    expect(buildAppConfig().showSeconds).toBe(true)
    expect(buildAppConfig().relativeDates).toBe(true)
    expect(buildAppConfig().autoExpandActiveQueueToasts).toBe(true)
  })
})
