import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { FilePane } from '@/components/pane/FilePane'
import { usePanesStore } from '@/stores/panes-store'
import { stubNavigatorPlatform } from '@/tests/utils/dom-stubs'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'
import { setPaneState, stubStoreAction } from '@/tests/utils/stores'
import { folder, resetFilePaneTestStores, restoreRealTimers, seedPane } from './file-pane-helpers'

const HORIZONTAL_SCROLL_OFFSET_PX = 128
const MAC_WHEEL_DELTA_PX = 64
const SAVED_SCROLL_TOP_PX = 180
const LIVE_SCROLL_TOP_PX = 20
const PERSISTED_SCROLL_TOP_PX = 240
const MID_LIST_SCROLL_TOP_PX = 300

describe('FilePane scrolling', () => {
  beforeEach(() => {
    resetFilePaneTestStores()
  })

  afterEach(() => {
    restoreRealTimers()
  })

  it('keeps macOS overlay scrollbars on the visible pane edges with vertical scroll containment', () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedPane({ entries: [folder('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const headerScroller = screen.getByTestId('file-pane-header-scroll-left')
    const scroller = screen.getByTestId('file-pane-scroll-left')
    const horizontalScroller = screen.getByTestId('file-pane-horizontal-scroll-left')
    expect(headerScroller).toHaveClass('overflow-hidden')
    expect(scroller).toHaveClass(
      'overflow-x-hidden',
      'overflow-y-auto',
      'overscroll-contain',
      'pb-2',
    )
    expect(horizontalScroller).toHaveClass(
      'absolute',
      'inset-x-0',
      'bottom-0',
      'overflow-x-auto',
      'overflow-y-hidden',
    )
    const row = within(screen.getByLabelText('Left pane')).getByRole('row', { name: /Alpha/ })
    expect(row.parentElement).toHaveClass('inset-x-0.75')
  })

  it('keeps the header aligned with the pane body while horizontally scrolling on macOS', () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedPane({ entries: [folder('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const header = screen.getByTestId('file-pane-header-scroll-left')
    const horizontalScroller = screen.getByTestId('file-pane-horizontal-scroll-left')

    Object.defineProperty(header, 'scrollLeft', {
      configurable: true,
      writable: true,
      value: 0,
    })

    fireEvent.scroll(horizontalScroller, { target: { scrollLeft: HORIZONTAL_SCROLL_OFFSET_PX } })

    expect(header.scrollLeft).toBe(HORIZONTAL_SCROLL_OFFSET_PX)
  })

  it('routes macOS horizontal wheel deltas to the pinned horizontal scroller', () => {
    onTestFinished(stubNavigatorPlatform('MacIntel'))
    seedPane({ entries: [folder('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const header = screen.getByTestId('file-pane-header-scroll-left')
    const scroller = screen.getByTestId('file-pane-scroll-left')
    const horizontalScroller = screen.getByTestId('file-pane-horizontal-scroll-left')

    Object.defineProperties(horizontalScroller, {
      clientWidth: { configurable: true, value: 100 },
      scrollWidth: { configurable: true, value: 300 },
      scrollLeft: { configurable: true, writable: true, value: 0 },
    })
    Object.defineProperty(header, 'scrollLeft', {
      configurable: true,
      writable: true,
      value: 0,
    })

    fireEvent.wheel(scroller, { deltaX: MAC_WHEEL_DELTA_PX })

    expect(horizontalScroller.scrollLeft).toBe(MAC_WHEEL_DELTA_PX)
    expect(header.scrollLeft).toBe(MAC_WHEEL_DELTA_PX)
  })

  it('keeps the header aligned with the pane body while horizontally scrolling off macOS', () => {
    seedPane({ entries: [folder('Alpha')], focusedEntryId: 'Alpha' })

    render(<FilePane paneId="left" />)

    const header = screen.getByTestId('file-pane-header-scroll-left')
    const scroller = screen.getByTestId('file-pane-scroll-left')
    expect(screen.queryByTestId('file-pane-horizontal-scroll-left')).not.toBeInTheDocument()
    expect(scroller).toHaveClass('overflow-x-auto', 'overflow-y-auto')

    Object.defineProperty(header, 'scrollLeft', {
      configurable: true,
      writable: true,
      value: 0,
    })

    fireEvent.scroll(scroller, {
      target: { scrollTop: 0, scrollLeft: HORIZONTAL_SCROLL_OFFSET_PX },
    })

    expect(header.scrollLeft).toBe(HORIZONTAL_SCROLL_OFFSET_PX)
  })

  it('restores history scroll after returning from a folder too short to scroll', () => {
    const longEntries = Array.from({ length: 40 }, (_, index) => folder(`Item ${index}`))
    seedPane({
      path: TEST_ROOT,
      entries: longEntries,
      scrollPositions: { [TEST_ROOT]: 180 },
    })

    const view = render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    let canScroll = true
    let scrollTop = 180
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = canScroll ? value : 0
      },
    })

    act(() => {
      canScroll = false
      setPaneState('left', {
        path: windowsChildPath(TEST_ROOT, 'short'),
        entries: [folder('Only child')],
        scrollPositions: { [TEST_ROOT]: 180, [windowsChildPath(TEST_ROOT, 'short')]: 0 },
      })
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(0)

    act(() => {
      setPaneState('left', {
        path: TEST_ROOT,
        entries: [folder('Only child')],
        scrollPositions: { [TEST_ROOT]: 180, [windowsChildPath(TEST_ROOT, 'short')]: 0 },
      })
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(0)

    act(() => {
      canScroll = true
      setPaneState('left', { entries: longEntries })
      view.rerender(<FilePane paneId="left" />)
    })

    expect(scroller.scrollTop).toBe(SAVED_SCROLL_TOP_PX)
  })

  it('stops forcing an unreachable saved scroll position once the folder has permanently shrunk (regression)', () => {
    // A real WebView clamps scrollTop short of an unreachable target; jsdom does not, so the clamp is stubbed.
    const longEntries = Array.from({ length: 40 }, (_, index) => folder(`Item ${index}`))
    seedPane({
      path: TEST_ROOT,
      entries: longEntries,
      scrollPositions: { [windowsChildPath(TEST_ROOT, 'shrunk')]: 500 },
    })

    const view = render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    const clampedScrollTop = 50
    let scrollTop = 0
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.min(value, clampedScrollTop)
      },
    })
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 100 })
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 100 })

    act(() => {
      setPaneState('left', {
        path: windowsChildPath(TEST_ROOT, 'shrunk'),
        entries: [folder('OnlyItem')],
      })
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(clampedScrollTop)

    act(() => {
      setPaneState('left', { entries: [folder('OnlyItem'), folder('SecondItem')] })
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(clampedScrollTop)

    fireEvent.scroll(scroller, { target: { scrollTop: LIVE_SCROLL_TOP_PX } })
    expect(scroller.scrollTop).toBe(LIVE_SCROLL_TOP_PX)

    act(() => {
      setPaneState('left', {
        entries: [folder('OnlyItem'), folder('SecondItem'), folder('ThirdItem')],
      })
      view.rerender(<FilePane paneId="left" />)
    })
    expect(scroller.scrollTop).toBe(LIVE_SCROLL_TOP_PX)
  })

  it('does not write to the store on scroll, but persists the live position on path change', () => {
    const setScrollPosition = vi.fn(usePanesStore.getState().setScrollPosition)
    onTestFinished(stubStoreAction(usePanesStore, 'setScrollPosition', setScrollPosition))

    seedPane({ path: TEST_ROOT, entries: [folder('Alpha')], scrollPositions: {} })
    render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    fireEvent.scroll(scroller, { target: { scrollTop: PERSISTED_SCROLL_TOP_PX } })
    expect(setScrollPosition).not.toHaveBeenCalled()

    setPaneState('left', { path: windowsChildPath(TEST_ROOT, 'child'), entries: [] })

    expect(setScrollPosition).toHaveBeenCalledWith('left', TEST_ROOT, PERSISTED_SCROLL_TOP_PX)
  })

  it('does not reset the live scroll position when the entry count changes on the same path (regression)', () => {
    const longEntries = Array.from({ length: 40 }, (_, index) => folder(`Item ${index}`))
    seedPane({ path: TEST_ROOT, entries: longEntries, scrollPositions: {} })

    const view = render(<FilePane paneId="left" />)
    const scroller = screen.getByTestId('file-pane-scroll-left')

    fireEvent.scroll(scroller, { target: { scrollTop: MID_LIST_SCROLL_TOP_PX } })
    expect(scroller.scrollTop).toBe(MID_LIST_SCROLL_TOP_PX)

    act(() => {
      setPaneState('left', { entries: [...longEntries, folder('Item 40'), folder('Item 41')] })
      view.rerender(<FilePane paneId="left" />)
    })

    expect(scroller.scrollTop).toBe(MID_LIST_SCROLL_TOP_PX)
  })
})
