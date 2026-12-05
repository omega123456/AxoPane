export const FORMAT_BYTES_CASES = [
  { bytes: 0, expected: '0 B' },
  { bytes: 512, expected: '512 B' },
  { bytes: 2048, expected: '2.0 KB' },
  { bytes: 5 * 1024 * 1024, expected: '5.0 MB' },
  { bytes: 3 * 1024 ** 4, expected: '3.0 TB' },
] as const

export const ONE_KILOBYTE_PER_SECOND = { bytesPerSecond: 1024, expected: '1.0 KB/s' }

export const FORMAT_ETA_CASES = [
  { seconds: 5, expected: 'about 5 sec left' },
  { seconds: 120, expected: 'about 2 min left' },
  { seconds: 7200, expected: 'about 2 hr left' },
] as const

export const SAMPLE_COUNT = 1248
export const PLURAL_COUNT = 2
export const LARGE_FILE_COUNT = 4_193_422
