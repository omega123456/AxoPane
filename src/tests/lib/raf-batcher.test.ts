import { describe, expect, it, vi } from 'vitest'
import { createRafBatcher } from '@/lib/raf-batcher'

const FIRST_ITEM = 1
const SECOND_ITEM = 2
const THIRD_ITEM = 3
const AFTER_CANCEL_ITEM = 9

function installFakeAnimationFrame() {
  let nextId = 0
  const callbacks = new Map<number, FrameRequestCallback>()

  const requestSpy = vi
    .spyOn(window, 'requestAnimationFrame')
    .mockImplementation((callback: FrameRequestCallback) => {
      nextId += 1
      callbacks.set(nextId, callback)
      return nextId
    })
  const cancelSpy = vi
    .spyOn(window, 'cancelAnimationFrame')
    .mockImplementation((handle: number) => {
      callbacks.delete(handle)
    })

  return {
    pendingCount: () => callbacks.size,
    step: (time = 0) => {
      const queued = [...callbacks.values()]
      callbacks.clear()
      for (const callback of queued) {
        callback(time)
      }
    },
    restore: () => {
      callbacks.clear()
      requestSpy.mockRestore()
      cancelSpy.mockRestore()
    },
  }
}

describe('createRafBatcher', () => {
  it('accumulates multiple pushes within a frame and flushes them together once', () => {
    const raf = installFakeAnimationFrame()
    try {
      const onFlush = vi.fn()
      const batcher = createRafBatcher<number>(onFlush)

      batcher.push(FIRST_ITEM)
      batcher.push(SECOND_ITEM)
      batcher.push(THIRD_ITEM)

      expect(raf.pendingCount()).toBe(1)
      expect(onFlush).not.toHaveBeenCalled()

      raf.step()

      expect(onFlush.mock.calls).toEqual([[[FIRST_ITEM, SECOND_ITEM, THIRD_ITEM]]])
    } finally {
      raf.restore()
    }
  })

  it('schedules a new frame for the next batch after a flush', () => {
    const raf = installFakeAnimationFrame()
    try {
      const onFlush = vi.fn()
      const batcher = createRafBatcher<string>(onFlush)

      batcher.push('a')
      raf.step()
      expect(onFlush.mock.calls).toEqual([[['a']]])

      batcher.push('b')
      batcher.push('c')
      raf.step()
      expect(onFlush.mock.calls).toEqual([[['a']], [['b', 'c']]])
    } finally {
      raf.restore()
    }
  })

  it('cancel discards buffered items and the pending frame without flushing', () => {
    const raf = installFakeAnimationFrame()
    try {
      const onFlush = vi.fn()
      const batcher = createRafBatcher<number>(onFlush)

      batcher.push(FIRST_ITEM)
      batcher.push(SECOND_ITEM)
      expect(raf.pendingCount()).toBe(1)

      batcher.cancel()
      expect(raf.pendingCount()).toBe(0)

      raf.step()
      expect(onFlush).not.toHaveBeenCalled()

      batcher.push(AFTER_CANCEL_ITEM)
      raf.step()
      expect(onFlush.mock.calls).toEqual([[[AFTER_CANCEL_ITEM]]])
    } finally {
      raf.restore()
    }
  })

  it('flush() synchronously drains the buffer without waiting for the real requestAnimationFrame', () => {
    const onFlush = vi.fn()
    const batcher = createRafBatcher<number>(onFlush)

    batcher.push(FIRST_ITEM)
    batcher.push(SECOND_ITEM)
    batcher.flush()

    expect(onFlush.mock.calls).toEqual([[[FIRST_ITEM, SECOND_ITEM]]])
  })

  it('flush() is a no-op when the buffer is empty', () => {
    const onFlush = vi.fn()
    const batcher = createRafBatcher<number>(onFlush)

    batcher.flush()

    expect(onFlush).not.toHaveBeenCalled()
  })

  it('flush() cancels a pending scheduled frame so it does not double-flush', () => {
    const raf = installFakeAnimationFrame()
    try {
      const onFlush = vi.fn()
      const batcher = createRafBatcher<number>(onFlush)

      batcher.push(FIRST_ITEM)
      batcher.flush()
      expect(raf.pendingCount()).toBe(0)
      expect(onFlush.mock.calls).toEqual([[[FIRST_ITEM]]])

      raf.step()
      expect(onFlush.mock.calls).toEqual([[[FIRST_ITEM]]])
    } finally {
      raf.restore()
    }
  })
})
