import { artworkService } from '../../services/artworkService';
import { frameService } from '../../services/frameService';
import { journalService } from '../../services/journalService';
import { leadService } from '../../services/leadService';
import { settingsService } from '../../services/settingsService';
import { storageRepository } from '../../services/storageService';
import {
  createConflictError,
  createNotFoundError,
  createValidationError,
  toRepositoryError,
} from '../errors';
import type {
  ArtworkRepository,
  FrameRepository,
  InquiryRepository,
  InquiryUpdateInput,
  JournalRepository,
  SettingsRepository,
} from '../interfaces';
import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkFilterOptions,
  ArtworkUpdateInput,
  ArtistSettings,
  CustomerLead,
  FrameCreateInput,
  FrameMolding,
  FrameUpdateInput,
  JournalCreateInput,
  JournalEntry,
  JournalListOptions,
  JournalUpdateInput,
  LeadCreateInput,
  LeadStatus,
} from '../types';

export class LocalArtworkRepository implements ArtworkRepository {
  async getById(id: string): Promise<Artwork | null> {
    try {
      return artworkService.list().find((item) => item.id === id) ?? null;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to load artwork.');
    }
  }

  async getBySlug(slug: string): Promise<Artwork | null> {
    try {
      return artworkService.getBySlug(slug);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to load artwork by slug.');
    }
  }

  async getAll(options?: ArtworkFilterOptions): Promise<Artwork[]> {
    try {
      return artworkService.list(options);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to list artworks.');
    }
  }

  async getMediums(): Promise<string[]> {
    try {
      return artworkService.getMediums();
    } catch (err) {
      throw toRepositoryError(err, 'Failed to resolve artwork mediums.');
    }
  }

  async getCategories(): Promise<string[]> {
    try {
      return artworkService.getCategories();
    } catch (err) {
      throw toRepositoryError(err, 'Failed to resolve artwork categories.');
    }
  }

  async create(input: ArtworkCreateInput): Promise<Artwork> {
    if (!input.title || !input.title.trim()) {
      throw createValidationError('Artwork title is required.');
    }
    try {
      return artworkService.create(input);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to create artwork.');
    }
  }

  async update(id: string, patch: ArtworkUpdateInput): Promise<Artwork> {
    try {
      const updated = artworkService.update(id, patch);
      if (!updated) {
        throw createNotFoundError('Artwork', id);
      }
      return updated;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to update artwork.');
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const removed = artworkService.remove(id);
      if (!removed) {
        throw createNotFoundError('Artwork', id);
      }
      return true;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to delete artwork.');
    }
  }
}

export class LocalFrameRepository implements FrameRepository {
  async getById(id: string): Promise<FrameMolding | null> {
    try {
      return frameService.getById(id);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to load frame profile.');
    }
  }

  async getBySku(sku: string): Promise<FrameMolding | null> {
    try {
      const normalized = sku.trim().toUpperCase();
      return frameService.list().find((f) => f.sku.toUpperCase() === normalized) ?? null;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to load frame profile by SKU.');
    }
  }

  async getAll(): Promise<FrameMolding[]> {
    try {
      return frameService.list();
    } catch (err) {
      throw toRepositoryError(err, 'Failed to list frame profiles.');
    }
  }

  async listCompatibleForArtwork(artwork: Artwork): Promise<FrameMolding[]> {
    try {
      return frameService.listCompatibleForArtwork(artwork);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to filter compatible frame profiles.');
    }
  }

  async create(input: FrameCreateInput): Promise<FrameMolding> {
    if (!input.name?.trim() || !input.sku?.trim()) {
      throw createValidationError('Frame name and SKU are required.');
    }
    try {
      const existing = frameService.list().some(
        (f) => f.sku.toUpperCase() === input.sku.trim().toUpperCase()
      );
      if (existing) {
        throw createConflictError(`Frame SKU "${input.sku.trim()}" already exists.`);
      }
      return frameService.create(input);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to create frame profile.');
    }
  }

  async update(id: string, patch: FrameUpdateInput): Promise<FrameMolding> {
    try {
      const updated = frameService.update(id, patch);
      if (!updated) {
        throw createNotFoundError('FrameMolding', id);
      }
      return updated;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to update frame profile.');
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const removed = frameService.remove(id);
      if (!removed) {
        throw createNotFoundError('FrameMolding', id);
      }
      return true;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to delete frame profile.');
    }
  }
}

export class LocalSettingsRepository implements SettingsRepository {
  async getById(id: string): Promise<ArtistSettings | null> {
    if (id !== '1' && id !== 'default') {
      return null;
    }
    return this.getSettings();
  }

  async getAll(): Promise<ArtistSettings[]> {
    return [await this.getSettings()];
  }

  async getSettings(): Promise<ArtistSettings> {
    try {
      return settingsService.get();
    } catch (err) {
      throw toRepositoryError(err, 'Failed to read studio settings.');
    }
  }

  async create(input: Partial<ArtistSettings>): Promise<ArtistSettings> {
    return this.updateSettings(input);
  }

  async update(id: string, patch: Partial<ArtistSettings>): Promise<ArtistSettings> {
    if (id !== '1' && id !== 'default') {
      throw createNotFoundError('ArtistSettings', id);
    }
    return this.updateSettings(patch);
  }

  async updateSettings(patch: Partial<ArtistSettings>): Promise<ArtistSettings> {
    try {
      return settingsService.update(patch);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to update studio settings.');
    }
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Studio settings cannot be deleted.');
  }
}

export class LocalJournalRepository implements JournalRepository {
  async getById(id: string): Promise<JournalEntry | null> {
    try {
      return journalService.list({ status: 'all' }).find((entry) => entry.id === id) ?? null;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to load journal entry.');
    }
  }

  async getBySlug(
    slug: string,
    options?: { includeDrafts?: boolean }
  ): Promise<JournalEntry | null> {
    try {
      return journalService.getBySlug(slug, options);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to load journal entry by slug.');
    }
  }

  async getAll(options?: JournalListOptions): Promise<JournalEntry[]> {
    try {
      return journalService.list(options);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to list journal entries.');
    }
  }

  async listPublished(): Promise<JournalEntry[]> {
    try {
      return journalService.listPublished();
    } catch (err) {
      throw toRepositoryError(err, 'Failed to list published journal entries.');
    }
  }

  async create(input: JournalCreateInput): Promise<JournalEntry> {
    if (!input.title?.trim() || !input.content?.trim()) {
      throw createValidationError('Journal entry title and content are required.');
    }
    try {
      return journalService.create(input);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to create journal entry.');
    }
  }

  async update(id: string, patch: JournalUpdateInput): Promise<JournalEntry> {
    try {
      const updated = journalService.update(id, patch);
      if (!updated) {
        throw createNotFoundError('JournalEntry', id);
      }
      return updated;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to update journal entry.');
    }
  }

  async publish(id: string): Promise<JournalEntry> {
    try {
      const published = journalService.publish(id);
      if (!published) {
        throw createNotFoundError('JournalEntry', id);
      }
      return published;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to publish journal entry.');
    }
  }

  async unpublish(id: string): Promise<JournalEntry> {
    try {
      const draft = journalService.unpublish(id);
      if (!draft) {
        throw createNotFoundError('JournalEntry', id);
      }
      return draft;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to unpublish journal entry.');
    }
  }

  async delete(id: string): Promise<boolean> {
    try {
      const removed = journalService.remove(id);
      if (!removed) {
        throw createNotFoundError('JournalEntry', id);
      }
      return true;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to delete journal entry.');
    }
  }
}

export class LocalInquiryRepository implements InquiryRepository {
  async getById(id: string): Promise<CustomerLead | null> {
    try {
      return leadService.list().find((item) => item.id === id) ?? null;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to load inquiry.');
    }
  }

  async getAll(): Promise<CustomerLead[]> {
    try {
      return leadService.list();
    } catch (err) {
      throw toRepositoryError(err, 'Failed to list inquiries.');
    }
  }

  async create(input: LeadCreateInput): Promise<CustomerLead> {
    if (!input.customerName?.trim()) {
      throw createValidationError('Customer name is required.');
    }
    const digits = input.phone.replace(/[^\d]/g, '');
    if (digits.length < 7) {
      throw createValidationError('Phone number must contain at least 7 digits.');
    }
    try {
      return leadService.submitInquiry(input);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to save inquiry.');
    }
  }

  async update(id: string, patch: InquiryUpdateInput): Promise<CustomerLead> {
    try {
      const list = storageRepository.getLeads();
      const target = list.find((l) => l.id === id);
      if (!target) {
        throw createNotFoundError('CustomerLead', id);
      }
      if (patch.status) {
        const updated = leadService.setStatus(id, patch.status);
        if (!updated) throw createNotFoundError('CustomerLead', id);
        return updated;
      }
      return target;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to update inquiry.');
    }
  }

  async updateStatus(id: string, status: LeadStatus): Promise<CustomerLead> {
    try {
      const updated = leadService.setStatus(id, status);
      if (!updated) {
        throw createNotFoundError('CustomerLead', id);
      }
      return updated;
    } catch (err) {
      throw toRepositoryError(err, 'Failed to update inquiry status.');
    }
  }

  async exportLeads(format: 'json' | 'csv'): Promise<string> {
    try {
      return leadService.exportAs(format);
    } catch (err) {
      throw toRepositoryError(err, 'Failed to export inquiries.');
    }
  }

  async delete(): Promise<boolean> {
    throw createConflictError('Historical inquiry records cannot be deleted.');
  }
}
