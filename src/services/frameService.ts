import type { Artwork } from '../types/artwork';
import type { FrameCreateInput, FrameMolding, FrameUpdateInput } from '../types/framing';
import { storageRepository } from './storageService';

export const frameService = {
  list(): FrameMolding[] {
    return storageRepository.getFrames();
  },

  listCompatibleForArtwork(artwork: Artwork): FrameMolding[] {
    const all = storageRepository.getFrames();
    return all.filter((frame) => {
      if (frame.isFloater && !artwork.isStretchedCanvas) {
        return false;
      }
      if (artwork.isStretchedCanvas && !frame.compatibleWithCanvas) {
        return false;
      }
      return true;
    });
  },

  getById(id: string | null): FrameMolding | null {
    if (!id) return null;
    return storageRepository.getFrames().find((f) => f.id === id) ?? null;
  },

  create(input: FrameCreateInput): FrameMolding {
    return storageRepository.saveFrame(input);
  },

  update(id: string, patch: FrameUpdateInput): FrameMolding | null {
    return storageRepository.updateFrame(id, patch);
  },

  remove(id: string): boolean {
    return storageRepository.deleteFrame(id);
  },
};
