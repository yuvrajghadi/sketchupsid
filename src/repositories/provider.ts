import type { SupabaseClient } from '@supabase/supabase-js';
import { getStorageHealth } from '../services/storageService';
import {
  getSupabaseClient,
  getSupabaseConfigStatus,
  type SupabaseEnvInput,
} from '../services/supabaseClient';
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
    settings: new SupabaseSettingsRepository(resolvedClient),
    journal: new SupabaseJournalRepository(resolvedClient),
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

/**
 * Resolves the active RepositoryProvider cleanly.
 * Keeps 'local' as default until remote staging configuration & UI migration are complete.
 * Never falls back silently from 'supabase' to 'localStorage'.
 */
export function getRepositoryProvider(
  kind: ProviderKind = 'local',
  envOverride?: SupabaseEnvInput
): RepositoryProvider {
  if (kind === 'supabase' || kind === 'remote') {
    if (envOverride) {
      return createSupabaseRepositoryProvider(undefined, envOverride);
    }
    if (!cachedSupabaseProvider) {
      cachedSupabaseProvider = createSupabaseRepositoryProvider();
    }
    return cachedSupabaseProvider;
  }

  if (!cachedLocalProvider) {
    cachedLocalProvider = createLocalRepositoryProvider();
  }
  return cachedLocalProvider;
}

export function resetRepositoryProviderCache(): void {
  cachedLocalProvider = null;
  cachedSupabaseProvider = null;
}
