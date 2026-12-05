import { describe, expect, it } from 'vitest'
import {
  expandabilityOf,
  pruneCachedSubtree,
  pruneTreeCache,
  TreeSingleFlight,
  type LazyTreeNode,
} from '@/stores/panes/tree-cache'

function node(path: string, lastAccess: number, children: string[] = []): LazyTreeNode {
  return {
    id: path,
    name: path,
    path: path,
    parentPath: null,
    children: children,
    expanded: false,
    loaded: true,
    expandability: 'unknown',
    lastAccess: lastAccess,
  }
}

const FIRST_ACCESS_TICK = 1
const SECOND_ACCESS_TICK = 2
const THIRD_ACCESS_TICK = 3
const FOURTH_ACCESS_TICK = 4
const CACHE_NODE_LIMIT = 2

describe('tree-cache', () => {
  it('uses the authoritative tri-state expandability contract', () => {
    expect(expandabilityOf({ expandability: 'empty' })).toBe('empty')
    expect(expandabilityOf({ expandability: 'nonEmpty' })).toBe('nonEmpty')
  })

  it('evicts least-recent unprotected nodes at the bounded limit', () => {
    const nodes = {
      a: node('a', FIRST_ACCESS_TICK),
      b: node('b', SECOND_ACCESS_TICK),
      c: node('c', THIRD_ACCESS_TICK),
    }
    expect(Object.keys(pruneTreeCache(nodes, ['a'], CACHE_NODE_LIMIT)).sort()).toEqual(['a', 'c'])
  })

  it('prunes an accepted removed directory cached subtree only', () => {
    const nodes = {
      root: node('root', FIRST_ACCESS_TICK, ['removed', 'kept']),
      removed: node('removed', SECOND_ACCESS_TICK, ['nested']),
      nested: node('nested', THIRD_ACCESS_TICK),
      kept: node('kept', FOURTH_ACCESS_TICK),
    }
    expect(Object.keys(pruneCachedSubtree(nodes, 'removed')).sort()).toEqual(['kept', 'root'])
  })

  it('shares an equivalent in-flight expansion request', async () => {
    const singleFlight = new TreeSingleFlight()
    let calls = 0
    let finish: () => void = () => undefined
    const load = () => {
      calls += 1
      return new Promise<void>((resolve) => {
        finish = resolve
      })
    }
    const first = singleFlight.run('C:\\tree', load)
    const second = singleFlight.run('C:\\tree', load)
    expect(calls).toBe(1)
    expect(second).toBe(first)
    finish()
    await first
  })
})
