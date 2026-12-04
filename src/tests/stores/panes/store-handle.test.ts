import { describe, expect, it, vi } from 'vitest'
import { usePanesStore } from '@/stores/panes-store'
import { panesStore } from '@/stores/panes/store-handle'

describe('panes store handle', () => {
  it('refuses access before panes-store binds the store', async () => {
    vi.resetModules()
    const unboundHandle = await import('@/stores/panes/store-handle')

    expect(() => unboundHandle.panesStore()).toThrow(
      'panes store used before panes-store created it',
    )
  })

  it('hands back the store panes-store created', () => {
    expect(panesStore()).toBe(usePanesStore)
  })
})
