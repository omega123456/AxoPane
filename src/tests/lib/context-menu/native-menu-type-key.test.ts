import { describe, expect, it } from 'vitest'
import {
  buildWarmRequestForEntry,
  extensionOf,
  nativeMenuTypeKeyForEntry,
} from '@/lib/context-menu/native-menu-type-key'
import { directoryEntry, fileEntry } from '@/tests/utils/entry-fixtures'
import { TEST_ROOT, windowsChildPath } from '@/tests/utils/fixture-constants'

describe('extensionOf', () => {
  it('extracts the lowercased extension of the final path component', () => {
    expect(extensionOf(windowsChildPath(TEST_ROOT, 'Report.PDF'))).toBe('pdf')
    expect(extensionOf('/home/user/report.pdf')).toBe('pdf')
  })

  it('treats a component with no dot as extensionless', () => {
    expect(extensionOf(windowsChildPath(TEST_ROOT, 'Documents'))).toBe('')
  })

  it('uses only the final dot-segment for multi-dot names', () => {
    expect(extensionOf(windowsChildPath(TEST_ROOT, 'archive.tar.gz'))).toBe('gz')
  })

  it('treats a leading-dot name as extensionless', () => {
    expect(extensionOf(windowsChildPath(TEST_ROOT, '.gitignore'))).toBe('')
  })

  it('treats a trailing-dot name as extensionless', () => {
    expect(extensionOf(windowsChildPath(TEST_ROOT, 'archive.'))).toBe('')
  })

  it('considers only the final path component, ignoring dots in parent directories', () => {
    expect(extensionOf('C:\\root.old\\readme')).toBe('')
    expect(extensionOf('C:\\root.old\\readme.txt')).toBe('txt')
  })

  it('resolves a dot that is not the first character even with a leading dot elsewhere', () => {
    expect(extensionOf('..gitignore')).toBe('gitignore')
  })
})

describe('nativeMenuTypeKeyForEntry', () => {
  it('derives file::<ext> for a file entry', () => {
    expect(nativeMenuTypeKeyForEntry(fileEntry(windowsChildPath(TEST_ROOT, 'Report.pdf')))).toBe(
      'file::pdf',
    )
  })

  it('derives file::<empty> for an extensionless file', () => {
    expect(nativeMenuTypeKeyForEntry(fileEntry(windowsChildPath(TEST_ROOT, 'README')))).toBe(
      'file::',
    )
  })

  it('derives folder::<ext> for a folder with a dotted name', () => {
    expect(
      nativeMenuTypeKeyForEntry(directoryEntry(windowsChildPath(TEST_ROOT, 'My.Project'))),
    ).toBe('folder::project')
  })

  it('derives folder:: for a plain folder name', () => {
    expect(
      nativeMenuTypeKeyForEntry(directoryEntry(windowsChildPath(TEST_ROOT, 'Documents'))),
    ).toBe('folder::')
  })
})

describe('buildWarmRequestForEntry', () => {
  it('builds a full LoadNativeMenuRequest for a file, mirroring the interactive single-file request', () => {
    const entry = fileEntry(windowsChildPath(TEST_ROOT, 'Report.pdf'))
    const request = buildWarmRequestForEntry(entry, TEST_ROOT, 'warm:file::pdf')

    expect(request).toEqual({
      requestId: 'warm:file::pdf',
      targetKind: 'file',
      targetPath: windowsChildPath(TEST_ROOT, 'Report.pdf'),
      folderPath: TEST_ROOT,
      selectedPaths: [windowsChildPath(TEST_ROOT, 'Report.pdf')],
    })
  })

  it('builds a full LoadNativeMenuRequest for a folder, mirroring the interactive single-folder request', () => {
    const entry = directoryEntry(windowsChildPath(TEST_ROOT, 'Documents'))
    const request = buildWarmRequestForEntry(entry, TEST_ROOT, 'warm:folder::')

    expect(request).toEqual({
      requestId: 'warm:folder::',
      targetKind: 'folder',
      targetPath: windowsChildPath(TEST_ROOT, 'Documents'),
      folderPath: TEST_ROOT,
      selectedPaths: [windowsChildPath(TEST_ROOT, 'Documents')],
    })
  })
})
