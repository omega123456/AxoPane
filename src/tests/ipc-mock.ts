import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import { afterEach, vi } from 'vitest'
import type {
  IpcCommandMap,
  IpcEventMap,
  ListDirResponse,
  SaveConfigRequest,
  SaveSessionRequest,
  SessionViewParams,
} from '@/lib/types/ipc'
import { fixtures, pluginFixtures, type PluginCommandMap } from './fixtures'
import { beginSessionResponse, sessionBaseline } from './utils/session-fixtures'

type CommandName = keyof IpcCommandMap
type CommandRequest<Command extends CommandName> = IpcCommandMap[Command]['request']
type CommandResponse<Command extends CommandName> = IpcCommandMap[Command]['response']

type CommandResponder<Command extends CommandName> =
  | CommandResponse<Command>
  | ((request: CommandRequest<Command>) => CommandResponse<Command>)

type AsyncCommandResponder<Command extends CommandName> =
  | CommandResponse<Command>
  | ((
      request: CommandRequest<Command>,
    ) => CommandResponse<Command> | Promise<CommandResponse<Command>>)

type OverrideMap = Partial<{ [Command in CommandName]: CommandResponder<Command> }>

type DerivedResponder<Command extends CommandName> = (
  request: CommandRequest<Command>,
) => CommandResponse<Command>

type DerivedResponders = Partial<{ [Command in CommandName]: DerivedResponder<Command> }>

type InvokeEnvelope = { payload?: unknown } | undefined

type EventListeners = Record<string, Set<(payload: unknown) => void> | undefined>

type PluginResponder<Command extends keyof PluginCommandMap> =
  | PluginCommandMap[Command]['response']
  | ((request: PluginCommandMap[Command]['request']) => PluginCommandMap[Command]['response'])

type PluginOverrideMap = Partial<{
  [Command in keyof PluginCommandMap]: PluginResponder<Command>
}>

type SessionDerivation = {
  paneId: string
  tabId: string
  path: string
  view: SessionViewParams
}

const overrides: OverrideMap = {}
const pluginOverrides: PluginOverrideMap = {}
const listeners: EventListeners = {}
const TAURI_RUNTIME_GLOBALS = ['__TAURI_INTERNALS__', '__TAURI_EVENT_PLUGIN_INTERNALS__']
const UNKNOWN_SESSION_PATH = ''

let derivedSessionCounter = 0
const sessionPathBySessionId = new Map<number, string>()

function cloneValue<Value>(value: Value): Value {
  return structuredClone(value)
}

function resolveListDir(request: CommandRequest<'list_dir'>): ListDirResponse {
  const override = overrides.list_dir
  if (typeof override === 'function') {
    return override(request)
  }
  if (override !== undefined) {
    return cloneValue(override)
  }
  return cloneValue(fixtures.list_dir)
}

function deriveSessionFromListing(derivation: SessionDerivation) {
  const listing = resolveListDir({ path: derivation.path, ...derivation.view })
  derivedSessionCounter += 1
  const response = beginSessionResponse({
    paneId: derivation.paneId,
    tabId: derivation.tabId,
    path: listing.path,
    entries: listing.entries,
    baseline: sessionBaseline({
      sessionId: derivedSessionCounter,
      navigationRevision: derivedSessionCounter,
    }),
  })
  sessionPathBySessionId.set(response.baseline.sessionId, response.path)
  return response
}

function reviseSessionFromListing(request: CommandRequest<'revise_directory_session_view'>) {
  return deriveSessionFromListing({
    paneId: request.paneId,
    tabId: request.tabId,
    path: sessionPathBySessionId.get(request.sessionId) ?? UNKNOWN_SESSION_PATH,
    view: request.view,
  })
}

function emptyRangePage(request: CommandRequest<'get_directory_session_range'>) {
  return {
    baseline: request.baseline,
    totalRows: 0,
    page: { pageIndex: request.pageIndex, entries: [] },
  }
}

function acceptEveryThumbnail(request: CommandRequest<'request_thumbnails'>) {
  return { revision: request.revision, acceptedCount: request.candidates.length }
}

function fixtureTreeChildrenForPath(request: CommandRequest<'list_tree_children'>) {
  const fixture = fixtures.list_tree_children
  if (request.path === fixture.path) {
    return cloneValue(fixture)
  }
  return { path: request.path, children: [] }
}

const derivedResponders: DerivedResponders = {
  begin_directory_session: deriveSessionFromListing,
  revise_directory_session_view: reviseSessionFromListing,
  get_directory_session_range: emptyRangePage,
  request_thumbnails: acceptEveryThumbnail,
  list_tree_children: fixtureTreeChildrenForPath,
}

function isFixtureCommand(command: string): command is CommandName {
  return Object.hasOwn(fixtures, command)
}

function fixtureResponse<Command extends CommandName>(command: Command): CommandResponse<Command> {
  if (!isFixtureCommand(command)) {
    throw new Error(`[vitest] Unmocked Tauri IPC command: ${String(command)}`)
  }
  return cloneValue(fixtures[command])
}

function getResponse<Command extends CommandName>(
  command: Command,
  request: CommandRequest<Command>,
): CommandResponse<Command> {
  const override: CommandResponder<Command> | undefined = overrides[command]
  if (typeof override === 'function') {
    return override(request)
  }
  if (override !== undefined) {
    return cloneValue(override)
  }
  const derive: DerivedResponder<Command> | undefined = derivedResponders[command]
  if (derive) {
    return derive(request)
  }
  return fixtureResponse(command)
}

function requestFromEnvelope<Command extends CommandName>(
  envelope: InvokeEnvelope,
): CommandRequest<Command> {
  // The transport hands the harness an untyped `{ payload }` envelope.
  return envelope?.payload as CommandRequest<Command>
}

function isPluginCommand(command: string): command is keyof PluginCommandMap {
  return Object.hasOwn(pluginFixtures, command)
}

function resolvePluginCommand<Command extends keyof PluginCommandMap>(
  command: Command,
  request: PluginCommandMap[Command]['request'],
): PluginCommandMap[Command]['response'] {
  const override: PluginResponder<Command> | undefined = pluginOverrides[command]
  if (typeof override === 'function') {
    return override(request)
  }
  if (override !== undefined) {
    return cloneValue(override)
  }
  return cloneValue(pluginFixtures[command])
}

function respondToPluginCommand(command: string, request: unknown) {
  if (!isPluginCommand(command)) {
    throw new Error(`[vitest] Unmocked Tauri IPC command: ${command}`)
  }
  return resolvePluginCommand(command, request as PluginCommandMap[typeof command]['request'])
}

function removeTauriRuntime() {
  clearMocks()
  for (const globalName of TAURI_RUNTIME_GLOBALS) {
    Reflect.deleteProperty(window, globalName)
  }
}

function clearRecord(record: object) {
  for (const key of Object.keys(record)) {
    Reflect.deleteProperty(record, key)
  }
}

export const ipc = {
  installTauriRuntime() {
    mockIPC(respondToPluginCommand)
  },
  overridePlugin<Command extends keyof PluginCommandMap>(
    command: Command,
    response: PluginResponder<Command>,
  ) {
    Object.assign(pluginOverrides, { [command]: response })
  },
  install() {
    vi.stubGlobal('__TAURI_IPC__', {
      invoke: <Command extends CommandName>(command: Command, envelope?: InvokeEnvelope) =>
        Promise.resolve(getResponse(command, requestFromEnvelope<Command>(envelope))),
      listen: (eventName: keyof IpcEventMap, callback: (payload: unknown) => void) => {
        const eventListeners = listeners[eventName] ?? new Set()
        eventListeners.add(callback)
        listeners[eventName] = eventListeners
        return Promise.resolve(() => {
          eventListeners.delete(callback)
        })
      },
    })
  },
  override<Command extends CommandName>(
    command: Command,
    response: AsyncCommandResponder<Command>,
  ) {
    Object.assign(overrides, { [command]: response })
  },
  reject<Command extends CommandName>(command: Command, error: unknown) {
    Object.assign(overrides, { [command]: () => Promise.reject(error) })
  },
  emit<EventName extends keyof IpcEventMap>(eventName: EventName, payload: IpcEventMap[EventName]) {
    listeners[eventName]?.forEach((listener) => {
      listener(payload)
    })
  },
  listenerCount(eventName: keyof IpcEventMap) {
    return listeners[eventName]?.size ?? 0
  },
  reset() {
    clearRecord(overrides)
    clearRecord(pluginOverrides)
    removeTauriRuntime()
    for (const eventListeners of Object.values(listeners)) {
      eventListeners?.clear()
    }
    sessionPathBySessionId.clear()
  },
}

export function spyOnCommand<Command extends CommandName>(command: Command) {
  const spy = vi.fn<(request: CommandRequest<Command>) => CommandResponse<Command>>(() =>
    fixtureResponse(command),
  )
  ipc.override(command, spy)
  return spy
}

export function captureFrontendLog() {
  return spyOnCommand('log_frontend')
}

export function echoSavedConfig() {
  const saveConfig = vi.fn((request: SaveConfigRequest) => request.config)
  ipc.override('save_config', saveConfig)
  return saveConfig
}

export function echoSavedSession() {
  const saveSession = vi.fn((request: SaveSessionRequest) => request.session)
  ipc.override('save_session', saveSession)
  return saveSession
}

afterEach(() => {
  ipc.reset()
})
