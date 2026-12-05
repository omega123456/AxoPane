import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useConfigStore } from '@/stores/config-store'
import {
  IDLE_OUTCOME,
  availableOutcome,
  failedCheckOutcome,
  useUpdaterStore,
  withUpdaterStatus,
} from '@/stores/updater-store'
import type { UpdateMetadataFixture } from '@/tests/fixtures'
import { CURRENT_APP_VERSION, NEXT_APP_VERSION } from '@/tests/utils/fixture-constants'
import {
  appUpdate,
  AVAILABLE_UPDATE_SUMMARY,
  UPDATE_NOTES,
  UPDATE_RELEASE_DATE,
  updateMetadata,
} from '@/tests/utils/update-fixtures'
import { ipc } from '@/tests/ipc-mock'

const WINDOWS_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
const UP_TO_DATE_RESET_MS = 4_000
const LATEST_UPDATE_RID = 7
const ONE_HOUR_MS = 3_600_000
const ONE_WEEK_MS = 604_800_000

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
    expect(state.update).toMatchObject({
      version: NEXT_APP_VERSION,
      currentVersion: CURRENT_APP_VERSION,
    })
    expect(state.summary).toMatchObject({
      version: NEXT_APP_VERSION,
      currentVersion: CURRENT_APP_VERSION,
    })
  })

  it('reports up to date on a manual check then settles back to idle', async () => {
    serveUpdateCheck(null)

    await useUpdaterStore.getState().checkForUpdate(true)
    expect(useUpdaterStore.getState().outcome.status).toBe('up-to-date')

    await vi.advanceTimersByTimeAsync(UP_TO_DATE_RESET_MS)
    expect(useUpdaterStore.getState().outcome.status).toBe('idle')
  })

  it('stays idle when a background check finds nothing', async () => {
    serveUpdateCheck(null)

    await useUpdaterStore.getState().checkForUpdate(false)
    expect(useUpdaterStore.getState().outcome.status).toBe('idle')
  })

  it('clears an already-surfaced update when a background check returns null', async () => {
    const update = appUpdate()
    useUpdaterStore.getState().setAvailable(update, AVAILABLE_UPDATE_SUMMARY)
    serveUpdateCheck(null)

    await useUpdaterStore.getState().checkForUpdate(false)
    expect(useUpdaterStore.getState().outcome).toMatchObject({
      status: 'idle',
      update: null,
      summary: null,
    })
  })

  it('clears an already-surfaced update on a manual recheck when nothing is available', async () => {
    const update = appUpdate()
    useUpdaterStore.getState().setAvailable(update, AVAILABLE_UPDATE_SUMMARY)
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
    const cachedUpdate = appUpdate()
    useUpdaterStore.getState().setAvailable(cachedUpdate, AVAILABLE_UPDATE_SUMMARY)
    serveUpdateCheck(updateMetadata({ rid: LATEST_UPDATE_RID, version: '0.3.0' }))
    const install = recordInstalls()

    await useUpdaterStore.getState().downloadAndInstall()
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ rid: LATEST_UPDATE_RID }))
    expect(cachedUpdate.downloadAndInstall).not.toHaveBeenCalled()
    expect(useUpdaterStore.getState().outcome).toMatchObject({
      update: { version: '0.3.0' },
      summary: {
        currentVersion: CURRENT_APP_VERSION,
        version: '0.3.0',
        notes: UPDATE_NOTES,
        date: UPDATE_RELEASE_DATE,
      },
      status: 'installing',
    })
  })

  it('reports an install failure after rechecking', async () => {
    const update = appUpdate()
    useUpdaterStore.getState().setAvailable(update, AVAILABLE_UPDATE_SUMMARY)
    serveUpdateCheck(updateMetadata())
    ipc.overridePlugin('plugin:updater|download_and_install', () => {
      throw new Error('disk full')
    })

    await useUpdaterStore.getState().downloadAndInstall()
    expect(useUpdaterStore.getState().outcome.status).toBe('error')
    expect(useUpdaterStore.getState().outcome.error).toBe('disk full')
  })

  it('drops a stale banner when install-time recheck finds nothing newer to install', async () => {
    const update = appUpdate()
    useUpdaterStore.getState().setAvailable(update, AVAILABLE_UPDATE_SUMMARY)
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
    const firstCheckCalls = [...check.mock.calls]
    expect(firstCheckCalls).toEqual([[expect.any(Object)]])

    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS)
    expect(check.mock.calls).toEqual([[expect.any(Object)], [expect.any(Object)]])

    useUpdaterStore.getState().stopPeriodicCheck()
    await vi.advanceTimersByTimeAsync(ONE_HOUR_MS)
    expect(check.mock.calls).toEqual([[expect.any(Object)], [expect.any(Object)]])
  })

  it('checks once but does not schedule polling when cadence is off', async () => {
    const check = serveUpdateCheck(null)
    useConfigStore.setState({ updateCheckInterval: 'off' })

    useUpdaterStore.getState().restartPeriodicCheck()
    await vi.advanceTimersByTimeAsync(0)
    expect(check.mock.calls).toEqual([[expect.any(Object)]])

    await vi.advanceTimersByTimeAsync(ONE_WEEK_MS)
    expect(check.mock.calls).toEqual([[expect.any(Object)]])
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
    const update = appUpdate()
    const summary = AVAILABLE_UPDATE_SUMMARY
    expect(availableOutcome(update, summary)).toEqual({
      update: update,
      summary: summary,
      status: 'available',
      error: null,
    })
    expect(failedCheckOutcome('offline')).toEqual({
      ...IDLE_OUTCOME,
      status: 'error',
      error: 'offline',
    })
    expect(withUpdaterStatus(availableOutcome(update, summary), 'installing')).toMatchObject({
      update: update,
      status: 'installing',
      error: null,
    })
  })
})
