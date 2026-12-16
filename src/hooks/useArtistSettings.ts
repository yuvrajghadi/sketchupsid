import { useCallback, useEffect, useState } from 'react';
import { getRepositoryProvider } from '../repositories';
import type { ArtistSettings } from '../types/settings';

export const SETTINGS_UPDATED_EVENT = 'gallery-settings-updated';

const EMPTY_ARTIST_SETTINGS: ArtistSettings = {
  artistName: "Sid's Artverse",
  displayArtistName: 'Siddhesh Gaonkar',
  studioTitle: 'Original Works & Custom Framing Atelier',
  tagline: 'Where imagination becomes art.',
  heroHeadline: 'Where imagination becomes art.',
  artistBiography: '',
  artistPhilosophy: '',
  paintingTechniques: '',
  exhibitionInfo: '',
  artistPortraitUrl: '',
  whatsappNumber: '',
  email: '',
  instagramUrl: '',
  location: '',
};

export function useArtistSettings() {
  const [settings, setSettings] = useState<ArtistSettings>(EMPTY_ARTIST_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const provider = getRepositoryProvider();
      const loaded = await provider.settings.getSettings();
      setSettings(loaded);
      setError(null);
    } catch (err) {
      const msg =
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Unable to load studio settings.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let isLocal = false;

    try {
      const provider = getRepositoryProvider();
      isLocal = provider.kind === 'local';
      setLoading(true);
      void provider.settings
        .getSettings()
        .then((loaded) => {
          if (cancelled) return;
          setSettings(loaded);
          setError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          const msg =
            err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
              ? err.message
              : 'Unable to load studio settings.';
          setError(msg);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } catch (err) {
      if (!cancelled) {
        const msg =
          err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
            ? err.message
            : 'Unable to initialize studio settings provider.';
        setError(msg);
        setLoading(false);
      }
    }

    const handleUpdate = () => {
      if (!cancelled) {
        void refresh();
      }
    };

    window.addEventListener(SETTINGS_UPDATED_EVENT, handleUpdate);
    if (isLocal) {
      window.addEventListener('storage', handleUpdate);
    }

    return () => {
      cancelled = true;
      window.removeEventListener(SETTINGS_UPDATED_EVENT, handleUpdate);
      if (isLocal) {
        window.removeEventListener('storage', handleUpdate);
      }
    };
  }, [refresh]);

  const updateSettings = useCallback(async (patch: Partial<ArtistSettings>): Promise<ArtistSettings> => {
    const provider = getRepositoryProvider();
    const next = await provider.settings.updateSettings(patch);
    setSettings(next);
    setError(null);
    window.dispatchEvent(new CustomEvent(SETTINGS_UPDATED_EVENT));
    return next;
  }, []);

  return { settings, loading, error, updateSettings, refresh };
}
