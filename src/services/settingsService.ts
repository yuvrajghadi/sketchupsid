import type { ArtistSettings } from '../types/settings';
import { storageRepository } from './storageService';

export const settingsService = {
  get(): ArtistSettings {
    return storageRepository.getArtistSettings();
  },

  update(patch: Partial<ArtistSettings>): ArtistSettings {
    return storageRepository.updateArtistSettings(patch);
  },
};
