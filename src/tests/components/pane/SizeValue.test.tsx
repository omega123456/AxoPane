import { render, screen } from '@testing-library/react'
import { beforeEach } from 'vitest'
import { SizeValue } from '@/components/pane/SizeValue'
import { usePanesStore } from '@/stores/panes-store'
import type { EntrySizeState } from '@/stores/panes/pane-state'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { resetAppStores } from '@/tests/utils/stores'

beforeEach(() => {
  resetAppStores()
})

type LowerBoundCase = {
  path: string
  sizeState: EntrySizeState
  expectedTitle: string
}

function lowerBoundState(skippedRoots: string[] | undefined, skippedMore?: number): EntrySizeState {
  return {
    state: 'ready',
    sizeBytes: 2048,
    source: 'index',
    isLowerBound: true,
    skippedRoots: skippedRoots,
    skippedMore: skippedMore,
  }
}

const EXTRA_SKIPPED_ROOTS = 2
const LOWER_BOUND_CASES: LowerBoundCase[] = [
  {
    path: 'C:\\many',
    sizeState: lowerBoundState(['Documents', 'Desktop', 'Downloads'], EXTRA_SKIPPED_ROOTS),
    expectedTitle:
      "Doesn't include Documents, Desktop, Downloads and 2 more. Open them to include them.",
  },
  {
    path: 'C:\\one',
    sizeState: lowerBoundState(['Documents']),
    expectedTitle: "Doesn't include Documents. Open it to include it.",
  },
  {
    path: 'C:\\two',
    sizeState: lowerBoundState(['Documents', 'Desktop']),
    expectedTitle: "Doesn't include Documents and Desktop. Open them to include them.",
  },
  {
    path: 'C:\\denied-below',
    sizeState: lowerBoundState(undefined),
    expectedTitle: "Doesn't include folders macOS blocked access to.",
  },
  {
    path: 'C:\\excluded',
    sizeState: { ...lowerBoundState(undefined), excludedRoots: ['build-cache'] },
    expectedTitle: "Doesn't include build-cache, which is excluded in Search index settings.",
  },
  {
    path: 'C:\\excluded-many',
    sizeState: { ...lowerBoundState(undefined, 1), excludedRoots: ['build-cache', 'dist'] },
    expectedTitle:
      "Doesn't include build-cache, dist and 1 more, which are excluded in Search index settings.",
  },
  {
    path: 'C:\\mixed',
    sizeState: { ...lowerBoundState(['Documents'], 1), excludedRoots: ['build-cache'] },
    expectedTitle:
      "Doesn't include Documents and 1 more. Open them to include them. Doesn't include build-cache, which is excluded in Search index settings.",
  },
]

describe('SizeValue', () => {
  it('renders each folder size state and file sizes', () => {
    usePanesStore.setState({
      sizeStates: {
        'C:\\calc': { state: 'calculating', sizeBytes: null, source: 'manual' },
        'C:\\ready': { state: 'ready', sizeBytes: 2048, source: 'everything' },
        'C:\\na': { state: 'na', sizeBytes: null, source: 'network' },
      },
    })

    const { rerender, container } = render(<SizeValue entry={directoryEntry('C:\\calc')} />)
    expect(container.querySelector('svg')).toBeInTheDocument()

    rerender(<SizeValue entry={directoryEntry('C:\\ready')} />)
    expect(screen.getByText('2.0 KB')).toBeInTheDocument()

    rerender(<SizeValue entry={directoryEntry('C:\\na')} />)
    expect(screen.getByText('N/A')).toBeInTheDocument()

    rerender(<SizeValue entry={directoryEntry('C:\\unknown')} />)
    expect(screen.getByText('—')).toBeInTheDocument()

    rerender(<SizeValue entry={fileEntry('C:\\file', { sizeBytes: 1048576 })} />)
    expect(screen.getByText('1.0 MB')).toBeInTheDocument()

    rerender(<SizeValue entry={fileEntry('C:\\empty', { sizeBytes: null })} />)
    expect(screen.getByText('—')).toBeInTheDocument()
  })

  it('labels the calculating spinner for screen readers', () => {
    usePanesStore.setState({
      sizeStates: {
        'C:\\calc': { state: 'calculating', sizeBytes: null, source: 'index' },
      },
    })

    render(<SizeValue entry={directoryEntry('C:\\calc')} />)
    expect(screen.getByText('Calculating size')).toHaveClass('sr-only')
  })

  it.each(LOWER_BOUND_CASES)(
    'renders lower bound tooltip for $path',
    ({ path, sizeState, expectedTitle }) => {
      usePanesStore.setState({ sizeStates: { [path]: sizeState } })

      render(<SizeValue entry={directoryEntry(path)} />)
      expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute('title', expectedTitle)
    },
  )

  it('renders denied, error, and refreshing folder size states', () => {
    usePanesStore.setState({
      sizeStates: {
        'C:\\denied': { state: 'na', sizeBytes: null, source: 'index', naReason: 'denied' },
        'C:\\error': { state: 'error', sizeBytes: null, source: 'manual' },
        'C:\\refreshing': { state: 'ready', sizeBytes: 1024, source: 'index', refreshing: true },
      },
    })

    const { rerender } = render(<SizeValue entry={directoryEntry('C:\\denied')} />)
    expect(screen.getByText('N/A')).toHaveAttribute(
      'title',
      'macOS blocked access. Grant Full Disk Access to include this folder.',
    )
    rerender(<SizeValue entry={directoryEntry('C:\\error')} />)
    expect(screen.getByText('N/A')).not.toHaveAttribute('title')

    rerender(<SizeValue entry={directoryEntry('C:\\refreshing')} />)
    expect(screen.getByText('1.0 KB')).not.toHaveAttribute('title')
  })
})
