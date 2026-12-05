import {
  driveRootForPath,
  findVolumeForPath,
  groupVolumesByCategory,
  isNetworkPath,
  isVolumeRoot,
  volumeCategory,
} from '@/lib/volumes'
import type { VolumeInfo } from '@/lib/types/ipc'

function volume(overrides: Partial<VolumeInfo> = {}): VolumeInfo {
  return {
    mountRoot: 'C:\\',
    label: 'Windows',
    totalBytes: 1,
    freeBytes: 1,
    isNetwork: false,
    isRemovable: false,
    ...overrides,
  }
}

describe('volumeCategory', () => {
  it('classifies fixed, removable, and network volumes', () => {
    expect(volumeCategory(volume())).toBe('fixed')
    expect(volumeCategory(volume({ isRemovable: true }))).toBe('removable')
    expect(volumeCategory(volume({ isNetwork: true }))).toBe('network')
  })

  it('treats a network mount as network even when it also reports removable', () => {
    expect(volumeCategory(volume({ isNetwork: true, isRemovable: true }))).toBe('network')
  })
})

describe('groupVolumesByCategory', () => {
  it('orders sections Drives → Removable → Network and only keeps non-empty ones', () => {
    const groups = groupVolumesByCategory([
      volume({ mountRoot: 'Z:\\', label: 'Share', isNetwork: true }),
      volume({ mountRoot: 'E:\\', label: 'USB', isRemovable: true }),
      volume({ mountRoot: 'C:\\', label: 'Windows' }),
    ])

    expect(groups.map((group) => group.label)).toEqual(['Drives', 'Removable', 'Network'])
    expect(groups[0].volumes.map((entry) => entry.mountRoot)).toEqual(['C:\\'])
    expect(groups[1].volumes.map((entry) => entry.mountRoot)).toEqual(['E:\\'])
    expect(groups[2].volumes.map((entry) => entry.mountRoot)).toEqual(['Z:\\'])
  })

  it('omits sections with no volumes', () => {
    const groups = groupVolumesByCategory([volume({ mountRoot: 'C:\\' })])
    expect(groups.map((group) => group.category)).toEqual(['fixed'])
  })

  it('returns nothing for an empty volume list', () => {
    expect(groupVolumesByCategory([])).toEqual([])
  })
})

describe('driveRootForPath', () => {
  const windowsDrive = volume({ mountRoot: 'C:\\', label: 'Windows' })
  const macRoot = volume({ mountRoot: '/', label: 'Macintosh HD' })
  const external = volume({ mountRoot: '/Volumes/External', label: 'External' })

  it('returns the mount root of the drive holding the path', () => {
    expect(driveRootForPath('C:\\Users\\me', [windowsDrive])).toBe('C:\\')
    expect(driveRootForPath('/Users/me', [macRoot, external])).toBe('/')
    expect(driveRootForPath('/Volumes/External/photos', [macRoot, external])).toBe(
      '/Volumes/External',
    )
  })

  it('ignores a same-length mount root that is not a prefix of the path', () => {
    const dataVolume = volume({ mountRoot: '/System/Volumes/Data', label: 'Data' })
    expect(driveRootForPath('/Users/sample.person/Projects', [macRoot, dataVolume])).toBe('/')
    expect(driveRootForPath('/System/Volumes/Data/Users', [macRoot, dataVolume])).toBe(
      '/System/Volumes/Data',
    )
  })

  it('keeps the path when no drive holds it', () => {
    expect(driveRootForPath('D:\\data', [windowsDrive])).toBe('D:\\data')
  })
})

describe('findVolumeForPath', () => {
  const windowsDrive = volume({ mountRoot: 'C:\\', label: 'Windows' })
  const mount = volume({ mountRoot: 'C:\\Mounted\\', label: 'Nested' })

  it('returns the volume containing a path', () => {
    expect(findVolumeForPath('C:\\Users\\me', [windowsDrive])).toBe(windowsDrive)
  })

  it('prefers the deepest mount root when volumes are nested', () => {
    expect(findVolumeForPath('C:\\Mounted\\data', [windowsDrive, mount])).toBe(mount)
    expect(findVolumeForPath('C:\\Users', [windowsDrive, mount])).toBe(windowsDrive)
  })

  it('returns null when no volume matches', () => {
    expect(findVolumeForPath('D:\\x', [windowsDrive])).toBeNull()
  })
})

describe('isNetworkPath', () => {
  it('uses the matching mounted volume on both supported platforms', () => {
    expect(
      isNetworkPath('Z:\\shared\\report.txt', [volume({ mountRoot: 'Z:\\', isNetwork: true })]),
    ).toBe(true)
    expect(
      isNetworkPath('/Volumes/team/project/report.txt', [
        volume({ mountRoot: '/Volumes/team', isNetwork: true }),
      ]),
    ).toBe(true)
    expect(isNetworkPath('C:\\Users\\me\\report.txt', [volume()])).toBe(false)
  })

  it('recognizes direct and extended UNC paths before volume discovery completes', () => {
    expect(isNetworkPath('\\\\server\\share\\report.txt', [])).toBe(true)
    expect(isNetworkPath('\\\\?\\UNC\\server\\share\\report.txt', [])).toBe(true)
    expect(isNetworkPath('\\\\?\\C:\\Users\\me\\report.txt', [])).toBe(false)
  })
})

describe('isVolumeRoot', () => {
  it('matches a drive root regardless of trailing separator or case', () => {
    const windowsDrive = volume({ mountRoot: 'C:\\' })
    expect(isVolumeRoot('C:\\', windowsDrive)).toBe(true)
    expect(isVolumeRoot('c:', windowsDrive)).toBe(true)
    expect(isVolumeRoot('C:\\Users', windowsDrive)).toBe(false)
  })

  it('matches a posix and network root', () => {
    expect(isVolumeRoot('/', volume({ mountRoot: '/' }))).toBe(true)
    expect(isVolumeRoot('/Work/foo', volume({ mountRoot: '/Work/Foo' }))).toBe(false)
    const share = volume({ mountRoot: '\\\\server\\share', isNetwork: true })
    expect(isVolumeRoot('\\\\server\\share\\', share)).toBe(true)
    expect(isVolumeRoot('\\\\server\\share\\sub', share)).toBe(false)
  })
})
