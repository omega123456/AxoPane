import { beforeEach } from 'vitest'
import { useKeymapStore } from '@/stores/keymap-store'

beforeEach(() => {
  useKeymapStore.getState().reset()
})

describe('keymap-store', () => {
  it('hydrates partial bindings, updates one command, and resets it to the default', () => {
    useKeymapStore.getState().hydrate({ rename: ['Ctrl+R'] })
    expect(useKeymapStore.getState().bindings.rename).toEqual(['Ctrl+R'])
    expect(useKeymapStore.getState().bindings.open).toContain('Enter')

    useKeymapStore.getState().setBinding('delete', ['Ctrl+D'])
    expect(useKeymapStore.getState().bindings.delete).toEqual(['Ctrl+D'])

    useKeymapStore.getState().resetBinding('delete')
    expect(useKeymapStore.getState().bindings.delete).toContain('Delete')
  })
})
