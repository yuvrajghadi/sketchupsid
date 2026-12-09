import { createUnexpectedError, createValidationError, isRepositoryError } from '../errors';

export const COMMERCE_LOCAL_STORAGE_KEYS = {
  INVENTORY: 'art_gallery_inventory_v1',
  ORDERS: 'art_gallery_orders_v1',
  CUSTOMERS: 'art_gallery_customers_v1',
  CUSTOMER_ADDRESSES: 'art_gallery_customer_addresses_v1',
} as const;

const memoryStore = new Map<string, string>();

export function getBrowserLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function readValidatedCollection<T>(
  key: string,
  validator: (item: unknown) => item is T
): T[] {
  const storage = getBrowserLocalStorage();
  let raw: string | null = null;
  try {
    raw = storage ? storage.getItem(key) : (memoryStore.get(key) ?? null);
  } catch (err) {
    throw createUnexpectedError(`Unable to read storage key "${key}".`, err);
  }

  if (raw === null) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw createValidationError(`Corrupted array data in storage key "${key}".`);
    }
    return parsed.filter(validator);
  } catch (err) {
    if (isRepositoryError(err)) throw err;
    throw createValidationError(`Invalid JSON stored under key "${key}".`);
  }
}

export function writeCollection<T>(key: string, items: T[]): void {
  const serialized = JSON.stringify(items);
  const storage = getBrowserLocalStorage();
  if (storage) {
    try {
      storage.setItem(key, serialized);
      return;
    } catch (err) {
      throw createUnexpectedError(
        `Failed writing storage key "${key}" (browser storage quota or access error).`,
        err
      );
    }
  }
  memoryStore.set(key, serialized);
}

export function createEntityId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
