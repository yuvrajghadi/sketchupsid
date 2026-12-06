import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Check, Trash2, Upload } from 'lucide-react';
import { useArtistSettings } from '../../hooks/useArtistSettings';
import type { ArtistSettings } from '../../types/settings';
import { processUploadedArtworkImage } from '../../utils/imageUtils';

export function SettingsManager() {
  const { settings, updateSettings } = useArtistSettings();
  const [form, setForm] = useState<ArtistSettings>(settings);
  const [savedBanner, setSavedBanner] = useState(false);
  const [portraitError, setPortraitError] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPortraitError('');
    updateSettings(form);
    setSavedBanner(true);
    window.setTimeout(() => setSavedBanner(false), 3000);
  };

  const handlePortraitUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPortraitError('');
    try {
      const processed = await processUploadedArtworkImage(file, 900);
      setForm((p) => ({ ...p, artistPortraitUrl: processed.dataUrl }));
    } catch (err) {
      setPortraitError(
        err instanceof Error ? err.message : 'Could not load that image. Try JPEG, PNG, or WebP.'
      );
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 border border-[#E7E3DC] bg-white p-6">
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
              onChange={(e) => setForm((p) => ({ ...p, artistPortraitUrl: e.target.value }))}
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
                onClick={() => setForm((p) => ({ ...p, artistPortraitUrl: '' }))}
                className="inline-flex items-center gap-1 border border-red-200 px-3 py-2 text-xs text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}
          </div>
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

      <div className="flex justify-end">
        <button
          type="submit"
          className="bg-[#18181B] px-6 py-3 text-xs font-medium tracking-[0.16em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
        >
          Save Studio Settings
        </button>
      </div>
    </form>
  );
}
