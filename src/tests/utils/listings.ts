import type { DirectoryEntry, ListDirRequest, ListDirResponse } from '@/lib/types/ipc'
import { ipc } from '@/tests/ipc-mock'

export type ListingsByPath = Record<string, DirectoryEntry[]>

type ListDirResponder = (request: ListDirRequest) => ListDirResponse

type PathRequest = { path: string }

type PathResponder<Request extends PathRequest, Response> = (request: Request) => Response

function emptyListing(request: ListDirRequest): ListDirResponse {
  return { path: request.path, entries: [] }
}

export function listingOf(entries: DirectoryEntry[]): ListDirResponder {
  return (request) => ({ path: request.path, entries: entries })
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

export function routeByPath<Request extends PathRequest, Response>(
  respondersByPath: Partial<Record<string, PathResponder<Request, Response>>>,
  fallback: PathResponder<Request, Response>,
): PathResponder<Request, Response> {
  return (request) => {
    const respond = respondersByPath[request.path] ?? fallback
    return respond(request)
  }
}
