import { describe, expect, it } from 'vitest'
import { runCompressCommand, runExtractCommand } from '@/lib/archive-commands'
import { ipc } from '@/tests/ipc-mock'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

describe('archive commands', () => {
  it('acknowledges queued archive operations without claiming final completion', async () => {
    ipc.override('start_op', () => 'op-archive-1')

    await expect(
      runCompressCommand({
        paths: [windowsChildPath(TEST_ROOT, 'Alpha')],
        destinationDir: TEST_ROOT,
      }),
    ).resolves.toBe('op-archive-1')

    await expect(
      runExtractCommand({
        paths: [windowsChildPath(TEST_ROOT, 'Alpha.zip')],
        destinationDir: TEST_ROOT,
      }),
    ).resolves.toBe('op-archive-1')
  })
})
