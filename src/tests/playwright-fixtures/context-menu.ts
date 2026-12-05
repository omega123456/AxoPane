import type { IpcCommandMap } from '@/lib/types/ipc'
import { nativeMenuItem } from '@/tests/utils/native-menu-fixtures'

type LoadNativeMenuResponse = IpcCommandMap['load_native_menu']['response']

export const contextMenuFixtures: {
  nativeExtras: LoadNativeMenuResponse
  emptyNativeExtras: LoadNativeMenuResponse
  nativeFailureMessage: string
} = {
  nativeExtras: {
    requestId: 'fixture-native-request',
    items: [
      nativeMenuItem({
        id: 'fixture-send-to-code',
        label: 'Open in VS Code',
        normalizedVerb: 'openinvscode',
        invokeToken: 'native:fixture-native-request:1',
        icon: {
          kind: 'dataUrl',
          dataUrl: 'data:image/png;base64,RkFLRQ==',
          alt: 'VS Code icon',
        },
      }),
      nativeMenuItem({
        id: 'fixture-archive-tools',
        label: '7-Zip',
        children: [
          nativeMenuItem({
            id: 'fixture-archive-open',
            label: 'Open archive',
            normalizedVerb: 'openarchive',
            invokeToken: 'native:fixture-native-request:2',
          }),
          nativeMenuItem({
            id: 'fixture-archive-test',
            label: 'Test archive',
            normalizedVerb: 'testarchive',
            invokeToken: 'native:fixture-native-request:3',
          }),
        ],
      }),
      nativeMenuItem({
        id: 'fixture-pin-to-quick-access',
        label: 'Pin to Quick access',
        normalizedVerb: 'pintoquickaccess',
        invokeToken: 'native:fixture-native-request:4',
      }),
    ],
  },
  emptyNativeExtras: {
    requestId: 'fixture-native-request',
    items: [],
  },
  nativeFailureMessage: 'Native shell extension lookup failed.',
}
