import type { IpcCommandMap } from '@/lib/types/ipc'

export const nativeMenuFixtures: Pick<
  { [CommandName in keyof IpcCommandMap]: IpcCommandMap[CommandName]['response'] },
  | 'load_native_menu'
  | 'warm_native_menus'
  | 'invoke_native_menu_action'
  | 'show_properties'
  | 'open_with'
  | 'list_applications'
  | 'set_default_application'
  | 'get_default_application'
> = {
  load_native_menu: {
    requestId: 'fixture-native-request',
    items: [
      {
        id: 'fixture-open-with',
        label: 'Open with Fixture',
        enabled: true,
        danger: false,
        canonicalActionKind: 'openWith',
        normalizedVerb: 'OpenWith',
        invokeToken: 'native:fixture-native-request:1',
        icon: null,
        children: [],
      },
      {
        id: 'fixture-archive-tools',
        label: 'Fixture archive tools',
        enabled: true,
        danger: false,
        canonicalActionKind: null,
        normalizedVerb: null,
        invokeToken: null,
        icon: null,
        children: [
          {
            id: 'fixture-compress',
            label: 'Add to fixture.zip',
            enabled: true,
            danger: false,
            canonicalActionKind: 'compress',
            normalizedVerb: 'compress',
            invokeToken: 'native:fixture-native-request:2',
            icon: null,
            children: [],
          },
          {
            id: 'fixture-extract',
            label: 'Extract with Fixture',
            enabled: true,
            danger: false,
            canonicalActionKind: 'extract',
            normalizedVerb: 'extract',
            invokeToken: 'native:fixture-native-request:3',
            icon: null,
            children: [],
          },
          {
            id: 'fixture-share-with-team',
            label: 'Share with team',
            enabled: true,
            danger: false,
            canonicalActionKind: null,
            normalizedVerb: 'sharewithteam',
            invokeToken: 'native:fixture-native-request:4',
            icon: null,
            children: [],
          },
        ],
      },
      {
        id: 'fixture-open-terminal',
        label: 'Open in Fixture Terminal',
        enabled: true,
        danger: false,
        canonicalActionKind: null,
        normalizedVerb: 'openinfixtureterminal',
        invokeToken: 'native:fixture-native-request:5',
        icon: {
          kind: 'dataUrl',
          dataUrl: 'data:image/png;base64,RkFLRQ==',
          alt: 'Fixture icon',
        },
        children: [],
      },
    ],
  },
  warm_native_menus: undefined,
  invoke_native_menu_action: {
    handled: true,
    message: 'invoked:fixture',
  },
  show_properties: {
    handled: false,
    message: 'unsupported',
  },
  open_with: {
    handled: false,
    message: 'unsupported',
  },
  list_applications: {
    apps: [
      {
        name: 'Fixture Preview',
        bundlePath: '/Applications/Fixture Preview.app',
        bundleId: 'com.example.fixture-preview',
        iconDataUrl: 'data:image/png;base64,RkFLRQ==',
      },
      {
        name: 'Fixture Text Edit',
        bundlePath: '/Applications/Fixture Text Edit.app',
        bundleId: 'com.example.fixture-textedit',
        iconDataUrl: null,
      },
    ],
  },
  set_default_application: {
    handled: true,
    message: 'default-application-set',
  },
  get_default_application: {
    app: {
      name: 'Fixture Preview',
      bundlePath: '/Applications/Fixture Preview.app',
      bundleId: 'com.example.fixture-preview',
      iconDataUrl: 'data:image/png;base64,RkFLRQ==',
    },
  },
}
