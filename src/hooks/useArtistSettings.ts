import { useCallback, useEffect, useState } from 'react';
import { settingsService } from '../services/settingsService';
import type { ArtistSettings } from '../types/settings';

export const SETTINGS_UPDATED_EVENT = 'gallery-settings-updated';

export function useArtistSettings() {
  const [settings, setSettings] = useState<ArtistSettings>(() => settingsService.get());

  const refresh = useCallback(() => {
    setSettings(settingsService.get());
  }, []);

  useEffect(() => {
    const handleUpdate = () => refresh();
    window.addEventListener(SETTINGS_UPDATED_EVENT, handleUpdate);
    window.addEventListener('storage', handleUpdate);
    return () => {
      window.removeEventListener(SETTINGS_UPDATED_EVENT, handleUpdate);
      window.removeEventListener('storage', handleUpdate);
    };
  }, [refresh]);

  const updateSettings = useCallback((patch: Partial<ArtistSettings>) => {
    const next = settingsService.update(patch);
    setSettings(next);
    window.dispatchEvent(new CustomEvent(SETTINGS_UPDATED_EVENT));
    return next;
  }, []);

  return { settings, updateSettings, refresh };
}
