import type {
  JournalCreateInput,
  JournalEntry,
  JournalStatus,
  JournalUpdateInput,
} from '../types/journal';
import { storageRepository } from './storageService';

export interface JournalListOptions {
  status?: JournalStatus | 'all';
}

function sortByNewest(entries: JournalEntry[]): JournalEntry[] {
  return [...entries].sort((a, b) => {
    const aTime = new Date(a.publishedAt || a.updatedAt || a.createdAt).getTime() || 0;
    const bTime = new Date(b.publishedAt || b.updatedAt || b.createdAt).getTime() || 0;
    return bTime - aTime;
  });
}

export const journalService = {
  list(options?: JournalListOptions): JournalEntry[] {
    const all = storageRepository.getJournalEntries();
    const filtered =
      options?.status && options.status !== 'all'
        ? all.filter((entry) => entry.status === options.status)
        : all;
    return sortByNewest(filtered);
  },

  listPublished(): JournalEntry[] {
    return this.list({ status: 'published' });
  },

  getBySlug(slug: string, options?: { includeDrafts?: boolean }): JournalEntry | null {
    const entry = storageRepository.getJournalEntryBySlug(slug);
    if (!entry) return null;
    if (!options?.includeDrafts && entry.status !== 'published') {
      return null;
    }
    return entry;
  },

  create(input: JournalCreateInput): JournalEntry {
    return storageRepository.saveJournalEntry(input);
  },

  update(id: string, patch: JournalUpdateInput): JournalEntry | null {
    return storageRepository.updateJournalEntry(id, patch);
  },

  publish(id: string): JournalEntry | null {
    return storageRepository.updateJournalEntry(id, {
      status: 'published',
      publishedAt: new Date().toISOString(),
    });
  },

  unpublish(id: string): JournalEntry | null {
    return storageRepository.updateJournalEntry(id, {
      status: 'draft',
    });
  },

  remove(id: string): boolean {
    return storageRepository.deleteJournalEntry(id);
  },
};
