import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkStatus,
  ArtworkUpdateInput,
} from '../types/artwork';
import { storageRepository } from './storageService';

export type ArtworkSortOption =
  | 'curated'
  | 'price-asc'
  | 'price-desc'
  | 'newest'
  | 'available-first';

export interface ArtworkFilterOptions {
  medium?: string | 'All';
  status?: ArtworkStatus | 'All';
  category?: string | 'All';
  search?: string;
  sort?: ArtworkSortOption;
}

function getEffectivePrice(artwork: Artwork): number | null {
  if (artwork.status === 'print_edition' && artwork.printSizes && artwork.printSizes.length > 0) {
    const validPrices = artwork.printSizes
      .map((s) => s.priceINR)
      .filter((p) => typeof p === 'number' && Number.isFinite(p) && p >= 0);
    if (validPrices.length > 0) return Math.min(...validPrices);
  }
  if (typeof artwork.basePriceINR === 'number' && Number.isFinite(artwork.basePriceINR) && artwork.basePriceINR >= 0) {
    return artwork.basePriceINR;
  }
  return null;
}

function getAvailabilityRank(status: ArtworkStatus): number {
  if (status === 'available') return 0;
  if (status === 'print_edition') return 1;
  return 2;
}

export function filterAndSortArtworks(
  items: Artwork[],
  filters?: ArtworkFilterOptions
): Artwork[] {
  if (!filters) return items;

  const query = filters.search?.trim().toLowerCase() ?? '';

  const filtered = items.filter((item) => {
    if (filters.medium && filters.medium !== 'All' && (item.medium || '').trim() !== filters.medium) {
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
    if (query) {
      const searchable = [
        item.title,
        item.description,
        item.medium,
        item.category,
        item.provenance,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(query)) {
        return false;
      }
    }
    return true;
  });

  const sortOption = filters.sort ?? 'curated';
  if (sortOption === 'curated') {
    return filtered;
  }

  const indexById = new Map(filtered.map((item, idx) => [item.id, idx]));

  return [...filtered].sort((a, b) => {
    if (sortOption === 'price-asc' || sortOption === 'price-desc') {
      const pa = getEffectivePrice(a);
      const pb = getEffectivePrice(b);
      if (pa === null && pb === null) return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
      if (pa === null) return 1;
      if (pb === null) return -1;
      if (pa !== pb) return sortOption === 'price-asc' ? pa - pb : pb - pa;
      return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
    }

    if (sortOption === 'newest') {
      const ya = typeof a.year === 'number' && Number.isFinite(a.year) ? a.year : null;
      const yb = typeof b.year === 'number' && Number.isFinite(b.year) ? b.year : null;
      if (ya === null && yb === null) return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
      if (ya === null) return 1;
      if (yb === null) return -1;
      if (ya !== yb) return yb - ya;
      return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
    }

    if (sortOption === 'available-first') {
      const ra = getAvailabilityRank(a.status);
      const rb = getAvailabilityRank(b.status);
      if (ra !== rb) return ra - rb;
      return (indexById.get(a.id) ?? 0) - (indexById.get(b.id) ?? 0);
    }

    return 0;
  });
}

export const artworkService = {
  list(filters?: ArtworkFilterOptions): Artwork[] {
    return filterAndSortArtworks(storageRepository.getArtworks(), filters);
  },

  getMediums(): string[] {
    const mediums = new Set<string>();
    for (const item of storageRepository.getArtworks()) {
      const m = item.medium?.trim();
      if (m) mediums.add(m);
    }
    return Array.from(mediums);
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
