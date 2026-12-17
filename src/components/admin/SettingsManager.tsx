import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Check, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useArtistSettings } from '../../hooks/useArtistSettings';
import { getRepositoryProvider } from '../../repositories';
import { isRepositoryError } from '../../repositories/errors';
import type { ArtistSettings } from '../../types/settings';
import { extractCanonicalEditorialPathFromUrlOrPath } from '../../utils/editorialPathUtils';
import {
  encodeImageFileToSingleWebp,
  processUploadedArtworkImage,
} from '../../utils/imageUtils';

export function SettingsManager() {
  const { settings, loading, error: loadError, updateSettings, refresh } = useArtistSettings();
  const [form, setForm] = useState<ArtistSettings>(settings);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);
  const [portraitError, setPortraitError] = useState('');
  const [portraitMeta, setPortraitMeta] = useState('');
  const [pendingPortraitFile, setPendingPortraitFile] = useState<File | null>(null);
  const [cleanupWarning, setCleanupWarning] = useState<{
    message: string;
    retryPath: string | null;
  } | null>(null);
  const [isRetryingCleanup, setIsRetryingCleanup] = useState(false);
  const objectPreviewUrlRef = useRef<string | null>(null);
  const cleanupInFlightPathsRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);

  const cleanupObsoletePortrait = useCallback(async (obsoletePath: string) => {
    const provider = getRepositoryProvider();
    if (provider.kind === 'local' || !provider.storage?.deleteEditorialMedia) return;
    if (cleanupInFlightPathsRef.current.has(obsoletePath)) return;

    cleanupInFlightPathsRef.current.add(obsoletePath);
    if (isMountedRef.current) {
      setIsRetryingCleanup(true);
    }

    try {
      await provider.storage.deleteEditorialMedia(obsoletePath);
      if (isMountedRef.current) {
        setCleanupWarning(null);
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      if (isRepositoryError(err) && (err.code === 'CONFLICT' || err.status === 409)) {
        setCleanupWarning({
          message:
            'Settings updated cleanly. The previous portrait remains preserved because it is still referenced.',
          retryPath: null,
        });
        return;
      }
      const reason =
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Storage cleanup failed.';
      setCleanupWarning({
        message: `Settings saved cleanly, but removing the superseded portrait failed (${reason}).`,
        retryPath: obsoletePath,
      });
    } finally {
      cleanupInFlightPathsRef.current.delete(obsoletePath);
      if (isMountedRef.current) {
        setIsRetryingCleanup(false);
      }
    }
  }, []);

  const clearPendingObjectUrl = useCallback(() => {
    if (objectPreviewUrlRef.current && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectPreviewUrlRef.current);
      objectPreviewUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearPendingObjectUrl();
    };
  }, [clearPendingObjectUrl]);

  useEffect(() => {
    if (!isDirty) {
      setForm(settings);
    }
  }, [settings, isDirty]);

  const updateField = <K extends keyof ArtistSettings>(key: K, value: ArtistSettings[K]) => {
    setIsDirty(true);
    setForm((p) => ({ ...p, [key]: value }));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (!form.artistName.trim() || !form.displayArtistName.trim()) {
      setSaveError('Artist display name and studio brand name are required.');
      return;
    }
    setPortraitError('');
    setSaveError(null);
    setIsSaving(true);
    let uploadedPortraitPath: string | null = null;
    try {
      const provider = getRepositoryProvider();
      let patchToPersist: Partial<ArtistSettings> = { ...form };

      if (provider.kind !== 'local') {
        if (pendingPortraitFile && provider.storage) {
          const { webpBlob } = await encodeImageFileToSingleWebp(pendingPortraitFile, 900);
          const uploaded = await provider.storage.uploadEditorialMedia({
            scope: 'studio',
            webpBlob,
          });
          uploadedPortraitPath = uploaded.publicPath;
          patchToPersist = {
            ...patchToPersist,
            artistPortraitUrl: uploaded.publicPath,
          };
        } else {
          const trimmedPortrait = form.artistPortraitUrl.trim();
          if (
            trimmedPortrait === settings.artistPortraitUrl.trim() ||
            trimmedPortrait.startsWith('blob:') ||
            trimmedPortrait.startsWith('data:')
          ) {
            const { artistPortraitUrl: _omit, ...rest } = patchToPersist;
            patchToPersist = rest;
          }
        }
      }

      const previousPortraitPath = extractCanonicalEditorialPathFromUrlOrPath(
        settings.artistPortraitUrl
      );

      let updatedSettings: ArtistSettings;
      try {
        updatedSettings = await updateSettings(patchToPersist);
      } catch (dbErr) {
        if (uploadedPortraitPath && provider.storage?.deleteEditorialMedia) {
          await provider.storage.deleteEditorialMedia(uploadedPortraitPath).catch(() => undefined);
        }
        throw dbErr;
      }

      const nextPortraitPath = uploadedPortraitPath
        ? uploadedPortraitPath
        : extractCanonicalEditorialPathFromUrlOrPath(updatedSettings.artistPortraitUrl);

      clearPendingObjectUrl();
      setPendingPortraitFile(null);
      setPortraitMeta('');
      setIsDirty(false);
      setSavedBanner(true);
      window.setTimeout(() => setSavedBanner(false), 3000);

      if (previousPortraitPath && previousPortraitPath !== nextPortraitPath) {
        await cleanupObsoletePortrait(previousPortraitPath);
      }
    } catch (err) {
      setSaveError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to save studio settings.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handlePortraitUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPortraitError('');
    setPortraitMeta('');

    const provider = getRepositoryProvider();
    if (provider.kind !== 'local' && provider.storage) {
      if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
        setPortraitError('Unsupported file type. Only JPEG, PNG, and WebP images are permitted.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setPortraitError('Portrait image exceeds the 15 MiB limit.');
        return;
      }
      clearPendingObjectUrl();
      setPendingPortraitFile(file);
      if (typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(file);
        objectPreviewUrlRef.current = objectUrl;
        updateField('artistPortraitUrl', objectUrl);
      } else {
        setIsDirty(true);
      }
      setPortraitMeta(`Ready for Supabase studio WebP upload (${file.name}). Encoded on save.`);
      return;
    }

    try {
      const processed = await processUploadedArtworkImage(file, 900);
      updateField('artistPortraitUrl', processed.dataUrl);
    } catch (err) {
      setPortraitError(
        err instanceof Error ? err.message : 'Could not load that image. Try JPEG, PNG, or WebP.'
      );
    }
  };

  return (
    <form
      onInput={() => setIsDirty(true)}
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-6 border border-[#E7E3DC] bg-white p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E3DC] pb-4">
        <div>
          <h2 className="font-editorial text-2xl text-[#18181B]">Studio &amp; Artist Settings</h2>
          <p className="text-xs text-[#77716A]">
            Configure your public artist profile, WhatsApp inquiry destination, and editorial copy.
          </p>
        </div>
        {savedBanner && (
          <span className="inline-flex items-center gap-1.5 border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
            <Check className="h-3.5 w-3.5" />
            Settings Saved
          </span>
        )}
      </div>

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1 border border-red-400 px-3 py-1 font-mono text-[11px] uppercase"
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        </div>
      )}

      {saveError && (
        <div className="border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          {saveError}
        </div>
      )}

      {cleanupWarning && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span>{cleanupWarning.message}</span>
          <div className="flex items-center gap-2">
            {cleanupWarning.retryPath && (
              <button
                type="button"
                disabled={isRetryingCleanup || isSaving}
                onClick={() => void cleanupObsoletePortrait(cleanupWarning.retryPath!)}
                className="inline-flex items-center gap-1 border border-amber-500 px-2.5 py-1 font-mono text-[11px] uppercase disabled:opacity-50"
              >
                <RefreshCw className="h-3 w-3" />
                {isRetryingCleanup ? 'Retrying Cleanup…' : 'Retry Cleanup'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setCleanupWarning(null)}
              className="font-mono text-[11px] uppercase underline"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {loading && (
        <p className="font-mono text-xs text-[#77716A] uppercase">Loading studio profile…</p>
      )}

      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Artist Display Name
          </label>
          <input
            type="text"
            required
            value={form.displayArtistName}
            onChange={(e) => setForm((p) => ({ ...p, displayArtistName: e.target.value }))}
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Studio Brand Name
          </label>
          <input
            type="text"
            required
            value={form.artistName}
            onChange={(e) => setForm((p) => ({ ...p, artistName: e.target.value }))}
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Studio Subtitle
          </label>
          <input
            type="text"
            value={form.studioTitle}
            onChange={(e) => setForm((p) => ({ ...p, studioTitle: e.target.value }))}
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Artist WhatsApp Number (with country code)
          </label>
          <input
            type="tel"
            value={form.whatsappNumber}
            onChange={(e) => setForm((p) => ({ ...p, whatsappNumber: e.target.value }))}
            placeholder="e.g. 9198XXXXXXXX (digits only or +91...)"
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
          <p className="mt-1 text-[11px] text-[#77716A]">
            Used directly by the &quot;Acquire / Inquire via WhatsApp&quot; workflow.
          </p>
        </div>

        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Studio Email
          </label>
          <input
            type="email"
            value={form.email}
            onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
            placeholder="studio@yourdomain.com"
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Instagram URL
          </label>
          <input
            type="url"
            value={form.instagramUrl}
            onChange={(e) => setForm((p) => ({ ...p, instagramUrl: e.target.value }))}
            placeholder="https://instagram.com/..."
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Studio Location
          </label>
          <input
            type="text"
            value={form.location}
            onChange={(e) => setForm((p) => ({ ...p, location: e.target.value }))}
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Homepage Tagline / Hero Headline
          </label>
          <input
            type="text"
            value={form.heroHeadline}
            onChange={(e) =>
              setForm((p) => ({
                ...p,
                heroHeadline: e.target.value,
                tagline: e.target.value,
              }))
            }
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Artist Portrait URL or Upload (Optional)
          </label>
          <div className="mt-1 flex flex-wrap gap-2">
            <input
              type="text"
              value={form.artistPortraitUrl}
              onChange={(e) => {
                if (pendingPortraitFile) {
                  clearPendingObjectUrl();
                  setPendingPortraitFile(null);
                  setPortraitMeta('');
                }
                updateField('artistPortraitUrl', e.target.value);
              }}
              placeholder="Leave blank to display SG monogram"
              className="min-w-0 flex-1 border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
            />
            <label className="inline-flex cursor-pointer items-center gap-1.5 border border-[#18181B] px-3 py-2 text-xs uppercase hover:bg-[#FAF9F6]">
              <Upload className="h-3.5 w-3.5" />
              Upload
              <input
                type="file"
                accept="image/*"
                onChange={handlePortraitUpload}
                className="hidden"
              />
            </label>
            {form.artistPortraitUrl && (
              <button
                type="button"
                onClick={() => {
                  clearPendingObjectUrl();
                  setPendingPortraitFile(null);
                  setPortraitMeta('');
                  updateField('artistPortraitUrl', '');
                }}
                className="inline-flex items-center gap-1 border border-red-200 px-3 py-2 text-xs text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
          {portraitMeta && <p className="mt-1 text-xs text-[#2F6B48]">{portraitMeta}</p>}
          {portraitError && <p className="mt-1 text-xs text-red-600">{portraitError}</p>}
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
          Artist Biography
        </label>
        <textarea
          rows={3}
          value={form.artistBiography}
          onChange={(e) => setForm((p) => ({ ...p, artistBiography: e.target.value }))}
          className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
        />
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Artistic Philosophy
          </label>
          <textarea
            rows={3}
            value={form.artistPhilosophy}
            onChange={(e) => setForm((p) => ({ ...p, artistPhilosophy: e.target.value }))}
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Painting Techniques
          </label>
          <textarea
            rows={3}
            value={form.paintingTechniques}
            onChange={(e) => setForm((p) => ({ ...p, paintingTechniques: e.target.value }))}
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
            Exhibition Information
          </label>
          <textarea
            rows={3}
            value={form.exhibitionInfo}
            onChange={(e) => setForm((p) => ({ ...p, exhibitionInfo: e.target.value }))}
            className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap justify-end gap-3">
        {(isDirty || pendingPortraitFile) && (
          <button
            type="button"
            disabled={isSaving}
            onClick={() => {
              clearPendingObjectUrl();
              setPendingPortraitFile(null);
              setPortraitMeta('');
              setPortraitError('');
              setSaveError(null);
              setForm(settings);
              setIsDirty(false);
            }}
            className="border border-[#E7E3DC] px-4 py-3 text-xs font-medium tracking-[0.14em] text-[#77716A] uppercase hover:border-[#18181B] hover:text-[#18181B] disabled:opacity-50"
          >
            Discard Unsaved Changes
          </button>
        )}
        <button
          type="submit"
          disabled={isSaving}
          className="bg-[#18181B] px-6 py-3 text-xs font-medium tracking-[0.16em] text-[#FAF9F6] uppercase hover:bg-[#B08D57] disabled:opacity-50"
        >
          {isSaving ? 'Saving Settings…' : 'Save Studio Settings'}
        </button>
      </div>
    </form>
  );
}
