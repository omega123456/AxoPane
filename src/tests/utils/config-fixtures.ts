import { defaultAppConfig } from '@/lib/app-config'
import type { AppConfig } from '@/lib/types/ipc'
import { defaultConfigSnapshot, type ConfigSnapshot } from '@/stores/config-store'

export function appConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...structuredClone(defaultAppConfig()), ...overrides }
}

export function configSnapshot(overrides: Partial<ConfigSnapshot> = {}): ConfigSnapshot {
  return { ...defaultConfigSnapshot(), ...overrides }
}
