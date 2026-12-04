import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUpdate } from '@/lib/updater'
import { useConfigStore } from '@/stores/config-store'
import {
  IDLE_OUTCOME,
  availableOutcome,
  failedCheckOutcome,
  useUpdaterStore,
  withUpdaterStatus,
} from '@/stores/updater-store'
import type { UpdateMetadataFixture } from '@/tests/fixtures'
import { ipc } from '@/tests/ipc-mock'

const WINDOWS_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'

function fakeUpdate(overrides: Partial<AppUpdate> = {}): AppUpdate {
  return {
    currentVersion: '0.1.0',
    version: '0.2.0',
    body: 'Fixes',
    date: '2026-06-24',
    downloadAndInstall: vi.fn(() => Promise.resolve()),
    ...overrides,
  }
}

function updateMetadata(overrides: Partial<UpdateMetadataFixture> = {}): UpdateMetadataFixture {
  return {
    rid: 1,
    currentVersion: '0.1.0',
    version: '0.2.0',
    body: 'Fixes',
    date: '2026-06-24',
    rawJson: {},
    ...overrides,
  }
}

function serveUpdateCheck(metadata: UpdateMetadataFixture | null) {
  const check = vi.fn(() => metadata)
  ipc.overridePlugin('plugin:updater|check', check)
  return check
}

function failUpdateCheck(message: string) {
  ipc.overridePlugin('plugin:updater|check', () => {
    throw new Error(message)
  })
}

function recordInstalls() {
  const install = vi.fn<(request: { rid: number }) => null>(() => null)
  ipc.overridePlugin('plugin:updater|download_and_install', install)
  return install
}

beforeEach(() => {
  vi.useFakeTimers()
  ipc.installTauriRuntime()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WINDOWS_USER_AGENT)
  useUpdaterStore.getState().stopPeriodicCheck()
  useUpdaterStore.getState().dismiss()
  useConfigStore.getState().reset()
})

afterEach(() => {
  useUpdaterStore.getState().stopPeriodicCheck()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('updater-store', () => {
  it('surfaces an available update from a manual check', async () => {
    serveUpdateCheck(updateMetadata())

    await useUpdaterStore.getState().checkForUpdate(true)

    const state = useUpdaterStore.getState().outcome
    expect(state.status).toBe('available')
    expect(state.update).toMatchObject({ version: '0.2.0', currentVersion: '0.1.0' })
    expect(state.summary).toMatchObject({ version: '0.2.0', currentVersion: '0.1.0' })
  })

  it('reports up to date on a manual check then settles back to idle', async () => {
    serveUpdateCheck(null)

    await useUpdaterStore.getState().checkForUpdate(true)
    expect(useUpdaterStore.getState().outcome.status).toBe('up-to-date')

    await vi.advanceTimersByTimeAsync(4_000)
    expect(useUpdaterStore.getState().outcome.status).toBe('idle')
  })

  it('stays idle when a background check finds nothing', async () => {
    serveUpdateCheck(null)

    await useUpdaterStore.getState().checkForUpdate(false)
    expect(useUpdaterStore.getState().outcome.status).toBe('idle')
  })

  it('clears an already-surfaced update when a background check returns null', async () => {
    const update = fakeUpdate()
    useUpdaterStore.getState().setAvailable(update, { currentVersion: '0.1.0', version: '0.2.0' })
    serveUpdateCheck(null)

    await useUpdaterStore.getState().checkForUpdate(false)
    expect(useUpdaterStore.getState().outcome).toMatchObject({
      status: 'idle',
      update: null,
      summary: null,
    })
  })

  it('clears an already-surfaced update on a manual recheck when nothing is available', async () => {
    const update = fakeUpdate()
    useUpdaterStore.getState().setAvailable(update, { currentVersion: '0.1.0', version: '0.2.0' })
    serveUpdateCheck(null)

    await useUpdaterStore.getState().checkForUpdate(true)
    expect(useUpdaterStore.getState().outcome).toMatchObject({
      status: 'up-to-date',
      update: null,
      summary: null,
    })
  })

  it('surfaces an error from a manual check but swallows background failures', async () => {
    failUpdateCheck('offline')

    await useUpdaterStore.getState().checkForUpdate(true)
    expect(useUpdaterStore.getState().outcome.status).toBe('error')
    expect(useUpdaterStore.getState().outcome.error).toBe('offline')

    useUpdaterStore.getState().dismiss()
    await useUpdaterStore.getState().checkForUpdate(false)
    expect(useUpdaterStore.getState().outcome.status).toBe('idle')
  })

  it('ignores a check while already checking or installing', async () => {
    const check = serveUpdateCheck(null)
    useUpdaterStore.getState().setStatus('installing')
    await useUpdaterStore.getState().checkForUpdate(true)
    expect(check).not.toHaveBeenCalled()
  })

  it('rechecks and installs the latest available update', async () => {
    const cachedUpdate = fakeUpdate()
    const latestRid = 7
    useUpdaterStore
      .getState()
      .setAvailable(cachedUpdate, { currentVersion: '0.1.0', version: '0.2.0' })
    serveUpdateCheck(updateMetadata({ rid: latestRid, version: '0.3.0' }))
    const install = recordInstalls()

    await useUpdaterStore.getState().downloadAndInstall()
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ rid: latestRid }))
    expect(cachedUpdate.downloadAndInstall).not.toHaveBeenCalled()
    expect(useUpdaterStore.getState().outcome).toMatchObject({
      update: { version: '0.3.0' },
      summary: { currentVersion: '0.1.0', version: '0.3.0', notes: 'Fixes', date: '2026-06-24' },
      status: 'installing',
    })
  })

  it('reports an install failure after rechecking', async () => {
    const update = fakeUpdate()
    useUpdaterStore.getState().setAvailable(update, { currentVersion: '0.1.0', version: '0.2.0' })
    serveUpdateCheck(updateMetadata())
    ipc.overridePlugin('plugin:updater|download_and_install', () => {
      throw new Error('disk full')
    })

    await useUpdaterStore.getState().downloadAndInstall()
    expect(useUpdaterStore.getState().outcome.status).toBe('error')
    expect(useUpdaterStore.getState().outcome.error).toBe('disk full')
  })

  it('drops a stale banner when install-time recheck finds nothing newer to install', async () => {
    const update = fakeUpdate()
    useUpdaterStore.getState().setAvailable(update, { currentVersion: '0.1.0', version: '0.2.0' })
    serveUpdateCheck(null)
    const install = recordInstalls()

    await useUpdaterStore.getState().downloadAndInstall()

    expect(install).not.toHaveBeenCalled()
    expect(useUpdaterStore.getState().outcome).toMatchObject({
      status: 'up-to-date',
      update: null,
      summary: null,
    })
  })

  it('does nothing when installing without an available update', async () => {
    const check = serveUpdateCheck(updateMetadata())
    const install = recordInstalls()
    await useUpdaterStore.getState().downloadAndInstall()
    expect(check).not.toHaveBeenCalled()
    expect(install).not.toHaveBeenCalled()
  })

  it('checks once on launch and polls at the configured cadence', async () => {
    const check = serveUpdateCheck(null)
    useConfigStore.setState({ updateCheckInterval: '1h' })

    useUpdaterStore.getState().startPeriodicCheck()
    await vi.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(check).toHaveBeenCalledTimes(2)

    useUpdaterStore.getState().stopPeriodicCheck()
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('checks once but does not schedule polling when cadence is off', async () => {
    const check = serveUpdateCheck(null)
    useConfigStore.setState({ updateCheckInterval: 'off' })

    useUpdaterStore.getState().restartPeriodicCheck()
    await vi.advanceTimersByTimeAsync(0)
    expect(check).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(604_800_000)
    expect(check).toHaveBeenCalledTimes(1)
  })

  it('exposes setStatus and dismiss helpers', () => {
    useUpdaterStore.getState().setStatus('error', 'boom')
    expect(useUpdaterStore.getState().outcome).toMatchObject({ status: 'error', error: 'boom' })

    useUpdaterStore.getState().dismiss()
    expect(useUpdaterStore.getState().outcome).toMatchObject({
      status: 'idle',
      update: null,
      summary: null,
    })
  })

  it('builds updater outcomes with named constructors', () => {
    const update = fakeUpdate()
    const summary = { currentVersion: '0.1.0', version: '0.2.0' }
    expect(availableOutcome(update, summary)).toEqual({
      update,
      summary,
      status: 'available',
      error: null,
    })
    expect(failedCheckOutcome('offline')).toEqual({
      ...IDLE_OUTCOME,
      status: 'error',
      error: 'offline',
    })
    expect(withUpdaterStatus(availableOutcome(update, summary), 'installing')).toMatchObject({
      update,
      status: 'installing',
      error: null,
    })
  })
})
