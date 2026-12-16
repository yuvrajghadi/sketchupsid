import type { SupabaseClient } from '@supabase/supabase-js';
import { getStorageHealth } from '../services/storageService';
import {
  getSupabaseClient,
  getSupabaseConfigStatus,
  resetSupabaseClientCache,
  type SupabaseEnvInput,
} from '../services/supabaseClient';
import { createValidationError } from './errors';
import type { BackendProviderHealth, ProviderKind, RepositoryProvider } from './interfaces';
import {
  LocalCustomerRepository,
  LocalInventoryRepository,
  LocalOrderRepository,
} from './local/localCommerceRepositories';
import {
  LocalArtworkRepository,
  LocalFrameRepository,
  LocalInquiryRepository,
  LocalJournalRepository,
  LocalSettingsRepository,
} from './local/localCoreRepositories';
import {
  SupabaseCustomerRepository,
  SupabaseInventoryRepository,
  SupabaseOrderRepository,
} from './supabase/supabaseCommerceRepositories';
import {
  SupabaseArtworkRepository,
  SupabaseFrameRepository,
  SupabaseInquiryRepository,
  SupabaseJournalRepository,
  SupabaseSettingsRepository,
} from './supabase/supabaseCoreRepositories';
import { SupabaseStorageRepository } from './supabase/supabaseStorageRepository';

export interface ProviderEnvInput extends SupabaseEnvInput {
  VITE_DATA_PROVIDER?: string;
}

function readDataProviderEnv(envOverride?: ProviderEnvInput): string {
  const metaEnv = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env ?? {};
  return (envOverride?.VITE_DATA_PROVIDER ?? metaEnv.VITE_DATA_PROVIDER ?? '').trim().toLowerCase();
}

/**
 * Resolves the configured repository provider strictly from VITE_DATA_PROVIDER.
 * - Unset or empty defaults safely to 'local'.
 * - 'local', 'supabase', and 'remote' are accepted.
 * - Any unknown value fails loudly with a validation error instead of falling back silently.
 */
export function resolveConfiguredProviderKind(envOverride?: ProviderEnvInput): ProviderKind {
  const configured = readDataProviderEnv(envOverride);
  if (!configured || configured === 'local') {
    return 'local';
  }
  if (configured === 'supabase' || configured === 'remote') {
    return configured;
  }
  throw createValidationError(
    `Invalid VITE_DATA_PROVIDER configuration: expected "local" or "supabase", received "${configured}".`
  );
}

export function isSupabaseProviderConfigured(envOverride?: ProviderEnvInput): boolean {
  const kind = resolveConfiguredProviderKind(envOverride);
  return kind === 'supabase' || kind === 'remote';
}

export function createLocalRepositoryProvider(): RepositoryProvider {
  return {
    kind: 'local',
    artworks: new LocalArtworkRepository(),
    frames: new LocalFrameRepository(),
    settings: new LocalSettingsRepository(),
    journal: new LocalJournalRepository(),
    inquiries: new LocalInquiryRepository(),
    inventory: new LocalInventoryRepository(),
    orders: new LocalOrderRepository(),
    customers: new LocalCustomerRepository(),
    async getHealth(): Promise<BackendProviderHealth> {
      const storageHealth = getStorageHealth();
      return {
        provider: 'local',
        configured: true,
        persistedToLocalStorage: storageHealth.persistedToLocalStorage,
        estimatedBytesUsed: storageHealth.estimatedBytesUsed,
        quotaWarning: storageHealth.quotaWarning,
      };
    },
  };
}

export function createSupabaseRepositoryProvider(
  client?: SupabaseClient,
  envOverride?: SupabaseEnvInput
): RepositoryProvider {
  const resolvedClient = client ?? getSupabaseClient(envOverride);
  const configStatus = client ? { configured: true, invalidReason: null } : getSupabaseConfigStatus(envOverride);

  const storageRepo = new SupabaseStorageRepository(resolvedClient);

  return {
    kind: 'supabase',
    artworks: new SupabaseArtworkRepository(resolvedClient, storageRepo),
    frames: new SupabaseFrameRepository(resolvedClient),
    settings: new SupabaseSettingsRepository(resolvedClient, storageRepo),
    journal: new SupabaseJournalRepository(resolvedClient, storageRepo),
    inquiries: new SupabaseInquiryRepository(resolvedClient),
    inventory: new SupabaseInventoryRepository(resolvedClient),
    orders: new SupabaseOrderRepository(resolvedClient),
    customers: new SupabaseCustomerRepository(resolvedClient),
    storage: storageRepo,
    async getHealth(): Promise<BackendProviderHealth> {
      return {
        provider: 'supabase',
        configured: configStatus.configured,
        persistedToLocalStorage: false,
        estimatedBytesUsed: 0,
        quotaWarning: configStatus.invalidReason,
      };
    },
  };
}

let cachedLocalProvider: RepositoryProvider | null = null;
let cachedSupabaseProvider: RepositoryProvider | null = null;
let overrideProviderForTests: RepositoryProvider | null = null;

/**
 * Resolves the active RepositoryProvider cleanly.
 * Defaults to 'local' when VITE_DATA_PROVIDER is unset.
 * Never falls back silently from 'supabase' to 'localStorage'.
 */
export function getRepositoryProvider(
  kind?: ProviderKind,
  envOverride?: ProviderEnvInput
): RepositoryProvider {
  if (overrideProviderForTests && kind === undefined && envOverride === undefined) {
    return overrideProviderForTests;
  }

  const resolvedKind = kind ?? resolveConfiguredProviderKind(envOverride);

  if (resolvedKind === 'supabase' || resolvedKind === 'remote') {
    if (envOverride) {
      return createSupabaseRepositoryProvider(undefined, envOverride);
    }
    if (!cachedSupabaseProvider) {
      cachedSupabaseProvider = createSupabaseRepositoryProvider();
    }
    return cachedSupabaseProvider;
  }

  if (resolvedKind === 'local') {
    if (!cachedLocalProvider) {
      cachedLocalProvider = createLocalRepositoryProvider();
    }
    return cachedLocalProvider;
  }

  throw createValidationError(`Unsupported repository provider kind: "${String(resolvedKind)}".`);
}

export function setRepositoryProviderForTesting(provider: RepositoryProvider | null): void {
  overrideProviderForTests = provider;
}

export function resetRepositoryProviderCache(): void {
  cachedLocalProvider = null;
  cachedSupabaseProvider = null;
  overrideProviderForTests = null;
  resetSupabaseClientCache();
}
