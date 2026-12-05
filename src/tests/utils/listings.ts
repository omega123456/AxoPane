import type { DirectoryEntry, ListDirRequest, ListDirResponse } from '@/lib/types/ipc'
import { ipc } from '@/tests/ipc-mock'

export type ListingsByPath = Record<string, DirectoryEntry[]>

type ListDirResponder = (request: ListDirRequest) => ListDirResponse

function emptyListing(request: ListDirRequest): ListDirResponse {
  return { path: request.path, entries: [] }
}

export function listingsByPath(
  entriesByPath: ListingsByPath,
  fallback: ListDirResponder = emptyListing,
): ListDirResponder {
  return (request) => {
    const entries = entriesByPath[request.path]
    if (entries === undefined) {
      return fallback(request)
    }
    return { path: request.path, entries: entries }
  }
}

export function serveListingsByPath(
  entriesByPath: ListingsByPath,
  fallback: ListDirResponder = emptyListing,
) {
  ipc.override('list_dir', listingsByPath(entriesByPath, fallback))
}
