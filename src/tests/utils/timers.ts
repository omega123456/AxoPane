import { vi } from 'vitest'

export type AnimationFrames = {
  requestedCount: () => number
  runRequestedSince: (requestedBefore: number) => void
  runPending: (frameTime: number) => void
  restore: () => void
}

export type FakeAnimationClock = {
  advanceTo: (frameTime: number) => void
  restore: () => void
}

type QueuedFrame = {
  handle: number
  callback: FrameRequestCallback
}

const FIRST_FRAME_TIME = 0

export async function withFakeTimers(run: () => Promise<void> | void) {
  vi.useFakeTimers()
  try {
    await run()
  } finally {
    vi.useRealTimers()
  }
}

export function captureAnimationFrames(): AnimationFrames {
  const requested: QueuedFrame[] = []
  const pendingHandles = new Set<number>()

  function runFrames(frames: QueuedFrame[], frameTime: number) {
    const runnable = frames.filter((frame) => pendingHandles.has(frame.handle))
    for (const frame of runnable) {
      pendingHandles.delete(frame.handle)
      frame.callback(frameTime)
    }
  }

  const requestSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const handle = requested.length + 1
    requested.push({ handle, callback })
    pendingHandles.add(handle)
    return handle
  })
  const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((handle) => {
    pendingHandles.delete(handle)
  })

  return {
    requestedCount: () => requested.length,
    runRequestedSince: (requestedBefore) => {
      runFrames(requested.slice(requestedBefore), FIRST_FRAME_TIME)
    },
    runPending: (frameTime) => {
      runFrames(requested, frameTime)
    },
    restore: () => {
      pendingHandles.clear()
      requestSpy.mockRestore()
      cancelSpy.mockRestore()
    },
  }
}

export function installFakeAnimationClock(): FakeAnimationClock {
  let now = FIRST_FRAME_TIME
  const frames = captureAnimationFrames()
  const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now)

  return {
    advanceTo: (frameTime) => {
      now = frameTime
      frames.runPending(frameTime)
    },
    restore: () => {
      frames.restore()
      nowSpy.mockRestore()
    },
  }
}
