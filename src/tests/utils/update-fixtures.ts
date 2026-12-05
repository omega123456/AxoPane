import { vi } from 'vitest'
import type { AppUpdate, UpdateSummary } from '@/lib/updater'
import type { UpdateMetadataFixture } from '@/tests/fixtures'
import { CURRENT_APP_VERSION, NEXT_APP_VERSION } from './fixture-constants'

export const UPDATE_NOTES = 'Fixes'
export const UPDATE_RELEASE_DATE = '2026-06-24'

export const AVAILABLE_UPDATE_SUMMARY: UpdateSummary = {
  currentVersion: CURRENT_APP_VERSION,
  version: NEXT_APP_VERSION,
}

export function appUpdate(overrides: Partial<AppUpdate> = {}): AppUpdate {
  return {
    currentVersion: CURRENT_APP_VERSION,
    version: NEXT_APP_VERSION,
    body: UPDATE_NOTES,
    date: UPDATE_RELEASE_DATE,
    downloadAndInstall: vi.fn(() => Promise.resolve()),
    ...overrides,
  }
}

export function updateMetadata(
  overrides: Partial<UpdateMetadataFixture> = {},
): UpdateMetadataFixture {
  return {
    rid: 1,
    currentVersion: CURRENT_APP_VERSION,
    version: NEXT_APP_VERSION,
    body: UPDATE_NOTES,
    date: UPDATE_RELEASE_DATE,
    rawJson: {},
    ...overrides,
  }
}
