import { render } from '@testing-library/react'
import { LocationIcon } from '@/components/icons/LocationIcon'
import { TRASH_PATH } from '@/lib/trash'
import type { VolumeInfo } from '@/lib/types/ipc'
import { volumeInfo } from '@/tests/utils/volume-fixtures'

function iconClass(path: string, volumes: VolumeInfo[]) {
  const { container } = render(<LocationIcon path={path} volumes={volumes} />)
  return container.querySelector('svg')?.getAttribute('class') ?? ''
}

/** Folders use the filled two-tone glyph rather than a Lucide outline. */
function isFolderGlyph(path: string, volumes: VolumeInfo[]) {
  const { container } = render(<LocationIcon path={path} volumes={volumes} />)
  return (
    container.querySelector('path.fill-folder-back') !== null &&
    container.querySelector('path.fill-folder') !== null
  )
}

describe('LocationIcon', () => {
  it('shows a hard-drive glyph at a fixed volume root', () => {
    expect(iconClass('C:\\', [volumeInfo()])).toContain('lucide-hard-drive')
  })

  it('shows a USB glyph at a removable volume root', () => {
    expect(iconClass('E:\\', [volumeInfo({ mountRoot: 'E:\\', isRemovable: true })])).toContain(
      'lucide-usb',
    )
  })

  it('shows a network glyph at a network share root', () => {
    expect(
      iconClass('\\\\server\\share', [
        volumeInfo({ mountRoot: '\\\\server\\share', isNetwork: true }),
      ]),
    ).toContain('lucide-network')
  })

  it('shows the two-tone folder glyph for a folder inside a volume', () => {
    expect(isFolderGlyph('C:\\Users\\me', [volumeInfo()])).toBe(true)
  })

  it('uses the same folder glyph for special folders', () => {
    expect(isFolderGlyph('C:\\Users\\me\\Downloads', [volumeInfo()])).toBe(true)
    expect(isFolderGlyph('C:\\code\\repo\\.git', [volumeInfo()])).toBe(true)
  })

  it('falls back to a plain folder when no volume is known', () => {
    expect(isFolderGlyph('C:\\anywhere', [])).toBe(true)
  })

  it('shows the trash glyph for the trash pane, regardless of volumes', () => {
    expect(iconClass(TRASH_PATH, [volumeInfo()])).toContain('lucide-trash-2')
  })

  it('colors icons to match the folder tree', () => {
    expect(iconClass('C:\\', [volumeInfo()])).toContain('text-light-text-secondary')
    expect(iconClass('E:\\', [volumeInfo({ mountRoot: 'E:\\', isRemovable: true })])).toContain(
      'text-volume-removable',
    )
    expect(
      iconClass('\\\\server\\share', [
        volumeInfo({ mountRoot: '\\\\server\\share', isNetwork: true }),
      ]),
    ).toContain('text-volume-network')
  })
})
