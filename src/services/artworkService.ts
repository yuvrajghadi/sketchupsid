import type { Artwork, ArtworkCreateInput, ArtworkMedium, ArtworkStatus, ArtworkUpdateInput } from '../types/artwork';
import { storageRepository } from './storageService';

export interface ArtworkFilterOptions {
  medium?: ArtworkMedium | 'All';
  status?: ArtworkStatus | 'All';
  category?: string | 'All';
}

export const artworkService = {
  list(filters?: ArtworkFilterOptions): Artwork[] {
    const items = storageRepository.getArtworks();
    if (!filters) return items;

    return items.filter((item) => {
      if (filters.medium && filters.medium !== 'All' && item.medium !== filters.medium) {
        return false;
      }
      if (filters.status && filters.status !== 'All' && item.status !== filters.status) {
        return false;
      }
      if (
        filters.category &&
        filters.category !== 'All' &&
        (item.category || '').trim() !== filters.category
      ) {
        return false;
      }
      return true;
    });
  },

  getCategories(): string[] {
    const categories = new Set<string>();
    for (const item of storageRepository.getArtworks()) {
      const cat = item.category?.trim();
      if (cat) categories.add(cat);
    }
    return Array.from(categories);
  },

  getBySlug(slug: string): Artwork | null {
    return storageRepository.getArtworkBySlug(slug);
  },

  create(input: ArtworkCreateInput): Artwork {
    return storageRepository.saveArtwork(input);
  },

  update(id: string, patch: ArtworkUpdateInput): Artwork | null {
    return storageRepository.updateArtwork(id, patch);
  },

  remove(id: string): boolean {
    return storageRepository.deleteArtwork(id);
  },
};
