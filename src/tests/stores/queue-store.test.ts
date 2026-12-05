import { beforeEach, describe, expect, it } from 'vitest'
import { ipc, spyOnCommand } from '@/tests/ipc-mock'
import type { OpSnapshot } from '@/lib/types/ipc'
import {
  activeConflict,
  hasUnfinishedWork,
  isTerminal,
  orderedOperations,
  useQueueStore,
} from '@/stores/queue-store'
import { percentToFraction } from '@/lib/numbers'
import { THROUGHPUT_BUCKETS } from '@/stores/queue/throughput'
import {
  BUCKET_ADVANCE_COPIED_BYTES,
  BUCKET_ADVANCE_FIRST,
  BUCKET_ADVANCE_HISTORY,
  BUCKET_ADVANCE_PEAK,
  BUCKET_ADVANCE_SECOND,
  conflictFor,
  DELETE_EXPECTED_HISTORY,
  DELETE_OPERATION_ID,
  DELETE_PROGRESS_STEPS,
  FROZEN_BUCKET_EXPECTED_HISTORY,
  FROZEN_BUCKET_FIRST,
  FROZEN_BUCKET_SAME_A,
  FROZEN_BUCKET_SAME_B,
  FROZEN_BUCKET_SECOND,
  HOLD_COMMITTED_HISTORY,
  HOLD_INITIAL,
  HOLD_NEXT_BUCKET,
  HOLD_SAME_BUCKET,
  HYDRATE_PRESERVE_SECOND,
  HYDRATE_PRESERVE_SNAPSHOT,
  INITIAL_PEAK,
  INITIAL_SAMPLE,
  OPERATION_ID,
  queueProgress,
  RATCHET_BURST,
  RATCHET_INITIAL,
  RATCHET_LAST_SAMPLE,
  RATCHET_PEAK,
  RATCHET_STALL,
  REGRESS_FIRST,
  REGRESS_HISTORY,
  REGRESS_PEAK,
  REGRESS_RESET,
  REGRESS_SECOND,
  RETRY_ADVANCED_PROGRESS,
  SECOND_OPERATION_ID,
  THOUSAND_STEPS_PROGRESS,
} from './queue-store.fixtures'

function throughputOf(operationId: string) {
  return useQueueStore.getState().throughput[operationId]
}

beforeEach(() => {
  ipc.install()
  useQueueStore.getState().reset()
})

describe('queue store', () => {
  it('hydrates operations, order and conflicts from a snapshot', () => {
    const snapshots: OpSnapshot[] = [
      { progress: queueProgress({ operationId: OPERATION_ID }), conflict: null },
      {
        progress: queueProgress({ operationId: SECOND_OPERATION_ID, status: 'conflict' }),
        conflict: conflictFor(SECOND_OPERATION_ID),
      },
    ]
    useQueueStore.getState().hydrate(snapshots)

    const state = useQueueStore.getState()
    expect(orderedOperations(state).map((operation) => operation.operationId)).toEqual([
      OPERATION_ID,
      SECOND_OPERATION_ID,
    ])
    expect(activeConflict(state)?.operationId).toBe(SECOND_OPERATION_ID)
    expect(state.throughput[OPERATION_ID]?.history).toEqual([INITIAL_SAMPLE])
    expect(state.throughput[OPERATION_ID]?.peak).toBe(INITIAL_PEAK)
  })

  it('opens a new smoothed bucket when progress advances into a new bucket', () => {
    useQueueStore.getState().applyProgress(BUCKET_ADVANCE_FIRST)
    useQueueStore.getState().applyProgress(BUCKET_ADVANCE_SECOND)

    const operations = orderedOperations(useQueueStore.getState())
    expect(operations.map((operation) => operation.copiedBytes)).toEqual([
      BUCKET_ADVANCE_COPIED_BYTES,
    ])
    // The new bucket opens at the EMA-smoothed rate (smoothing carries across
    // the boundary so the leading edge never jumps): 100 + (300 - 100)*0.25 = 150.
    expect(throughputOf(OPERATION_ID)?.history).toEqual(BUCKET_ADVANCE_HISTORY)
    // Peak tracks the displayed (smoothed) rate, non-decreasing.
    expect(throughputOf(OPERATION_ID)?.peak).toBe(BUCKET_ADVANCE_PEAK)
  })

  it('ratchets the throughput peak up only — a stall never drops it', () => {
    useQueueStore.getState().applyProgress(RATCHET_INITIAL)
    useQueueStore.getState().applyProgress(RATCHET_BURST)
    // The burst smooths to 100 + (600 - 100)*0.25 = 225.
    expect(throughputOf(OPERATION_ID)?.peak).toBe(RATCHET_PEAK)

    // A non-advancing stall EMA-steps the active bucket down
    // (225 + (0 - 225)*0.25 = 168.75); the frozen peak must hold at the earlier
    // high (225) so the Y ceiling never drops.
    useQueueStore.getState().applyProgress(RATCHET_STALL)
    // A stall inside the same bucket never touches the frozen plotted point and
    // never drops the peak; the drop would only ever surface as a *new* frozen
    // point once progress crosses into the next bucket.
    expect(throughputOf(OPERATION_ID)?.history.at(-1)).toEqual(RATCHET_LAST_SAMPLE)
    expect(throughputOf(OPERATION_ID)?.peak).toBe(RATCHET_PEAK)
  })

  it('holds the plotted point within a bucket and commits the carried EMA when it advances', () => {
    useQueueStore.getState().applyProgress(HOLD_INITIAL)
    useQueueStore.getState().applyProgress(HOLD_SAME_BUCKET)

    // Within a bucket the EMA steps internally (100 -> 125) but the plotted point
    // is untouched — there is no provisional point that moves as it settles.
    expect(throughputOf(OPERATION_ID)?.history).toEqual([INITIAL_SAMPLE])

    // Crossing into a new bucket commits one frozen point at the carried EMA
    // value (125), gated so the repeated 200 B/s reading does not step it again.
    useQueueStore.getState().applyProgress(HOLD_NEXT_BUCKET)
    expect(throughputOf(OPERATION_ID)?.history).toEqual(HOLD_COMMITTED_HISTORY)
  })

  it('resets throughput history when percent or counters regress', () => {
    useQueueStore.getState().applyProgress(REGRESS_FIRST)
    useQueueStore.getState().applyProgress(REGRESS_SECOND)
    useQueueStore.getState().applyProgress(REGRESS_RESET)

    expect(throughputOf(OPERATION_ID)?.history).toEqual(REGRESS_HISTORY)
    expect(throughputOf(OPERATION_ID)?.peak).toBe(REGRESS_PEAK)
  })

  it('keeps delete throughput history when progress is monotonic', () => {
    for (const step of DELETE_PROGRESS_STEPS) {
      useQueueStore.getState().applyProgress(step)
    }

    expect(throughputOf(DELETE_OPERATION_ID)?.history).toEqual(DELETE_EXPECTED_HISTORY)
  })

  it('preserves existing throughput history when hydrate runs again', () => {
    useQueueStore.getState().applyProgress(HOLD_INITIAL)
    useQueueStore.getState().applyProgress(HYDRATE_PRESERVE_SECOND)

    const existingHistory = throughputOf(OPERATION_ID)?.history
    const existingPeak = throughputOf(OPERATION_ID)?.peak
    useQueueStore.getState().hydrate([{ progress: HYDRATE_PRESERVE_SNAPSHOT, conflict: null }])

    expect(throughputOf(OPERATION_ID)?.history).toEqual(existingHistory)
    // Hydrate never lowers the peak (here the snapshot rate is below it).
    expect(throughputOf(OPERATION_ID)?.peak).toBe(existingPeak)
  })

  it('buckets samples by progress so history stays bounded no matter how many events arrive', () => {
    for (const step of THOUSAND_STEPS_PROGRESS) {
      useQueueStore.getState().applyProgress(step)
    }

    const history = throughputOf(OPERATION_ID)?.history ?? []
    const distinctBuckets = new Set(
      history.map((point) =>
        Math.min(
          THROUGHPUT_BUCKETS - 1,
          Math.floor(percentToFraction(point.percent) * THROUGHPUT_BUCKETS),
        ),
      ),
    )
    expect([...distinctBuckets]).toEqual(
      Array.from({ length: THROUGHPUT_BUCKETS }, (_, index) => index),
    )
    for (let index = 1; index < history.length; index += 1) {
      expect(history[index].percent).toBeGreaterThanOrEqual(history[index - 1].percent)
    }
  })

  it('commits one frozen point per bucket and never mutates it within the bucket', () => {
    const apply = ({ percent, rate }: { percent: number; rate: number }) =>
      useQueueStore.getState().applyProgress(
        queueProgress({
          operationId: OPERATION_ID,
          progressPercent: percent,
          copiedBytes: percent,
          completedItems: Math.floor(percent),
          bytesPerSecond: rate,
        }),
      )

    apply(FROZEN_BUCKET_FIRST)
    apply(FROZEN_BUCKET_SECOND)
    const afterTwo = throughputOf(OPERATION_ID)?.history
    expect(afterTwo).toEqual(FROZEN_BUCKET_EXPECTED_HISTORY)

    // Further events inside the same bucket as 10% neither append nor edit any
    // plotted point — the whole history stays byte-for-byte identical, so the
    // chart never draws a point that later moves as it settles.
    apply(FROZEN_BUCKET_SAME_A)
    apply(FROZEN_BUCKET_SAME_B)
    expect(throughputOf(OPERATION_ID)?.history).toEqual(afterTwo)
  })

  it('clears a conflict when the op leaves the conflict state', () => {
    useQueueStore.getState().applyConflict(conflictFor(OPERATION_ID))
    expect(activeConflict(useQueueStore.getState())?.operationId).toBe(OPERATION_ID)

    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: OPERATION_ID, status: 'active' }))
    expect(activeConflict(useQueueStore.getState())).toBeUndefined()
  })

  it('expands the panel when a conflict arrives', () => {
    expect(useQueueStore.getState().expanded).toBe(false)
    useQueueStore.getState().applyConflict(conflictFor(OPERATION_ID))
    expect(useQueueStore.getState().expanded).toBe(true)
  })

  it('toggles expansion', () => {
    useQueueStore.getState().toggleExpanded()
    expect(useQueueStore.getState().expanded).toBe(true)
    useQueueStore.getState().toggleExpanded()
    expect(useQueueStore.getState().expanded).toBe(false)
  })

  it('pause/resume proxy to IPC and optimistically update status', () => {
    const pauseSpy = spyOnCommand('pause_op')
    const resumeSpy = spyOnCommand('resume_op')

    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: OPERATION_ID, status: 'active' }))
    useQueueStore.getState().pause(OPERATION_ID)
    expect(pauseSpy).toHaveBeenCalled()
    expect(useQueueStore.getState().operations[OPERATION_ID].status).toBe('paused')

    useQueueStore.getState().resume(OPERATION_ID)
    expect(resumeSpy).toHaveBeenCalled()
    expect(useQueueStore.getState().operations[OPERATION_ID].status).toBe('active')
  })

  it('cancel proxies to IPC', () => {
    const cancelSpy = spyOnCommand('cancel_op')
    useQueueStore.getState().applyProgress(queueProgress({ operationId: OPERATION_ID }))
    useQueueStore.getState().cancel(OPERATION_ID)
    expect(cancelSpy).toHaveBeenCalled()
  })

  it('skip proxies to IPC', () => {
    const skipSpy = spyOnCommand('skip_op')
    useQueueStore.getState().skip(OPERATION_ID)
    expect(skipSpy).toHaveBeenCalled()
  })

  it('retry resets a failed op to pending', () => {
    ipc.override('retry_op', () => undefined)
    useQueueStore
      .getState()
      .applyProgress(
        queueProgress({ operationId: OPERATION_ID, status: 'failed', errorMessage: 'boom' }),
      )
    useQueueStore.getState().applyProgress(RETRY_ADVANCED_PROGRESS)
    useQueueStore.getState().retry(OPERATION_ID)
    const operation = useQueueStore.getState().operations[OPERATION_ID]
    expect(operation.status).toBe('pending')
    expect(operation.errorMessage).toBeNull()
    expect(throughputOf(OPERATION_ID)?.history).toEqual([])
    expect(throughputOf(OPERATION_ID)?.peak).toBe(0)
  })

  it('resolve clears the conflict locally', () => {
    ipc.override('resolve_conflict', () => undefined)
    useQueueStore.getState().applyConflict(conflictFor(OPERATION_ID))
    useQueueStore
      .getState()
      .resolve({ id: OPERATION_ID, resolution: 'skip', applyToAll: false, renameTo: null })
    expect(activeConflict(useQueueStore.getState())).toBeUndefined()
  })

  it('pause/resume/retry on unknown ids are safe no-ops', () => {
    ipc.override('pause_op', () => undefined)
    ipc.override('resume_op', () => undefined)
    ipc.override('retry_op', () => undefined)
    useQueueStore.getState().pause('missing')
    useQueueStore.getState().resume('missing')
    useQueueStore.getState().retry('missing')
    expect(orderedOperations(useQueueStore.getState())).toHaveLength(0)
  })

  it('removeOperation prunes the op, its order entry and any conflict', () => {
    useQueueStore.getState().applyConflict(conflictFor(OPERATION_ID))
    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: OPERATION_ID, status: 'completed' }))
    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: SECOND_OPERATION_ID, status: 'active' }))

    useQueueStore.getState().removeOperation(OPERATION_ID)

    const state = useQueueStore.getState()
    expect(state.order).toEqual([SECOND_OPERATION_ID])
    expect(state.operations[OPERATION_ID]).toBeUndefined()
    expect(state.conflicts[OPERATION_ID]).toBeUndefined()
    expect(state.throughput[OPERATION_ID]?.history).toBeUndefined()
    expect(state.throughput[OPERATION_ID]?.peak).toBeUndefined()
    expect(orderedOperations(state).map((operation) => operation.operationId)).toEqual([
      SECOND_OPERATION_ID,
    ])
  })

  it('removeOperation on an unknown id is a safe no-op', () => {
    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: OPERATION_ID, status: 'active' }))
    useQueueStore.getState().removeOperation('missing')
    expect(
      orderedOperations(useQueueStore.getState()).map((operation) => operation.operationId),
    ).toEqual([OPERATION_ID])
  })

  it('dismisses only terminal operations', () => {
    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: OPERATION_ID, status: 'cancelled' }))
    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: SECOND_OPERATION_ID, status: 'active' }))

    useQueueStore.getState().dismissOperation(OPERATION_ID)
    useQueueStore.getState().dismissOperation(SECOND_OPERATION_ID)

    expect(useQueueStore.getState().operations[OPERATION_ID]).toBeUndefined()
    expect(useQueueStore.getState().operations[SECOND_OPERATION_ID]).toBeDefined()
    expect(throughputOf(OPERATION_ID)?.history).toBeUndefined()
    expect(throughputOf(SECOND_OPERATION_ID)?.history).toBeDefined()
    expect(throughputOf(OPERATION_ID)?.peak).toBeUndefined()
    expect(throughputOf(SECOND_OPERATION_ID)?.peak).toBeDefined()
  })

  it('reports terminal status and unfinished work', () => {
    expect(isTerminal('completed')).toBe(true)
    expect(isTerminal('active')).toBe(false)

    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: OPERATION_ID, status: 'completed' }))
    expect(hasUnfinishedWork(useQueueStore.getState())).toBe(false)

    useQueueStore
      .getState()
      .applyProgress(queueProgress({ operationId: SECOND_OPERATION_ID, status: 'active' }))
    expect(hasUnfinishedWork(useQueueStore.getState())).toBe(true)
  })
})
