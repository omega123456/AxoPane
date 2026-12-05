import type { NativeMenuItem } from '@/lib/types/ipc'

export type NativeMenuItemSpec = Partial<NativeMenuItem> & Pick<NativeMenuItem, 'id' | 'label'>

export function nativeMenuItem(spec: NativeMenuItemSpec): NativeMenuItem {
  return {
    enabled: true,
    danger: false,
    canonicalActionKind: null,
    normalizedVerb: null,
    invokeToken: null,
    icon: null,
    children: [],
    ...spec,
  }
}
