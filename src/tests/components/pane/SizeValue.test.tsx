import { render, screen } from '@testing-library/react'
import { beforeEach } from 'vitest'
import { SizeValue } from '@/components/pane/SizeValue'
import { usePanesStore } from '@/stores/panes-store'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { resetAppStores } from '@/tests/utils/stores'

beforeEach(() => {
  resetAppStores()
})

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

  it('labels the spinner and renders lower bounds, their tooltips and denied folders', () => {
    const bound = (skippedRoots: string[] | undefined, skippedMore?: number) =>
      ({
        state: 'ready',
        sizeBytes: 2048,
        source: 'index',
        isLowerBound: true,
        skippedRoots: skippedRoots,
        skippedMore: skippedMore,
      }) as const
    const extraSkippedRoots = 2
    usePanesStore.setState({
      sizeStates: {
        'C:\\calc': { state: 'calculating', sizeBytes: null, source: 'index' },
        'C:\\many': bound(['Documents', 'Desktop', 'Downloads'], extraSkippedRoots),
        'C:\\one': bound(['Documents']),
        'C:\\two': bound(['Documents', 'Desktop']),
        'C:\\denied-below': bound(undefined),
        'C:\\excluded': { ...bound(undefined), excludedRoots: ['build-cache'] },
        'C:\\excluded-many': { ...bound(undefined, 1), excludedRoots: ['build-cache', 'dist'] },
        'C:\\mixed': { ...bound(['Documents'], 1), excludedRoots: ['build-cache'] },
        'C:\\denied': { state: 'na', sizeBytes: null, source: 'index', naReason: 'denied' },
        'C:\\error': { state: 'error', sizeBytes: null, source: 'manual' },
        'C:\\refreshing': { state: 'ready', sizeBytes: 1024, source: 'index', refreshing: true },
      },
    })

    const { rerender } = render(<SizeValue entry={directoryEntry('C:\\calc')} />)
    expect(screen.getByText('Calculating size')).toHaveClass('sr-only')

    rerender(<SizeValue entry={directoryEntry('C:\\many')} />)
    expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute(
      'title',
      "Doesn't include Documents, Desktop, Downloads and 2 more. Open them to include them.",
    )
    rerender(<SizeValue entry={directoryEntry('C:\\one')} />)
    expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute(
      'title',
      "Doesn't include Documents. Open it to include it.",
    )
    rerender(<SizeValue entry={directoryEntry('C:\\two')} />)
    expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute(
      'title',
      "Doesn't include Documents and Desktop. Open them to include them.",
    )
    rerender(<SizeValue entry={directoryEntry('C:\\denied-below')} />)
    expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute(
      'title',
      "Doesn't include folders macOS blocked access to.",
    )
    rerender(<SizeValue entry={directoryEntry('C:\\excluded')} />)
    expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute(
      'title',
      "Doesn't include build-cache, which is excluded in Search index settings.",
    )
    rerender(<SizeValue entry={directoryEntry('C:\\excluded-many')} />)
    expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute(
      'title',
      "Doesn't include build-cache, dist and 1 more, which are excluded in Search index settings.",
    )
    rerender(<SizeValue entry={directoryEntry('C:\\mixed')} />)
    expect(screen.getByText('≥ 2.0 KB')).toHaveAttribute(
      'title',
      "Doesn't include Documents and 1 more. Open them to include them. Doesn't include build-cache, which is excluded in Search index settings.",
    )

    rerender(<SizeValue entry={directoryEntry('C:\\denied')} />)
    expect(screen.getByText('N/A')).toHaveAttribute(
      'title',
      'macOS blocked access. Grant Full Disk Access to include this folder.',
    )
    rerender(<SizeValue entry={directoryEntry('C:\\error')} />)
    expect(screen.getByText('N/A')).not.toHaveAttribute('title')

    // Refreshing keeps the last value with no visual change.
    rerender(<SizeValue entry={directoryEntry('C:\\refreshing')} />)
    expect(screen.getByText('1.0 KB')).not.toHaveAttribute('title')
  })
})
