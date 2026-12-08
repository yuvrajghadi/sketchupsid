import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkMedium,
  ArtworkStatus,
  PrintSizeOption,
} from '../../types/artwork';
import { artworkService } from '../../services/artworkService';
import { getStorageHealth } from '../../services/storageService';
import { processUploadedArtworkImage } from '../../utils/imageUtils';
import { formatDimensions, formatINR } from '../../utils/formatCurrency';
import { StatusBadge } from '../common/StatusBadge';
import { ArtworkImage } from '../common/ArtworkImage';

const MEDIUM_OPTIONS: ArtworkMedium[] = [
  'Oil on Canvas',
  'Acrylic on Canvas',
  'Watercolor',
  'Mixed Media',
  'Fine Art Print',
];

const COLLECTION_SUGGESTIONS = [
  'Historical Portraits',
  'Sacred & Devotional',
  'Portrait Studies',
  'Abstract',
  'Landscapes',
];

const EMPTY_FORM: ArtworkCreateInput = {
  title: '',
  slug: '',
  artistName: "Sid's Artverse",
  medium: 'Acrylic on Canvas',
  year: new Date().getFullYear(),
  widthInches: 16,
  heightInches: 20,
  depthInches: 0.75,
  basePriceINR: 25000,
  status: 'available',
  isStretchedCanvas: true,
  imageUrl: '',
  description: '',
  provenance: 'Direct from the artist studio.',
  featured: false,
  category: 'Portrait Studies',
  isProvisional: false,
  isDemo: false,
  printSizes: [],
};

export function ArtworkManager() {
  const [artworks, setArtworks] = useState<Artwork[]>(() => artworkService.list());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ArtworkCreateInput>(EMPTY_FORM);
  const [uploadError, setUploadError] = useState('');
  const [uploadMeta, setUploadMeta] = useState('');
  const [storageWarning, setStorageWarning] = useState<string | null>(
    () => getStorageHealth().quotaWarning
  );

  const reload = () => {
    setArtworks(artworkService.list());
    setStorageWarning(getStorageHealth().quotaWarning);
  };

  const categorySuggestions = useMemo(() => {
    const merged = new Set(COLLECTION_SUGGESTIONS);
    for (const art of artworks) {
      if (art.category?.trim()) merged.add(art.category.trim());
    }
    return Array.from(merged);
  }, [artworks]);

  const provisionalCount = useMemo(
    () => artworks.filter((a) => a.isProvisional).length,
    [artworks]
  );

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, printSizes: [] });
    setUploadError('');
    setUploadMeta('');
    setFormOpen(true);
  };

  const openEdit = (artwork: Artwork) => {
    setEditingId(artwork.id);
    setForm({
      ...artwork,
      category: artwork.category ?? '',
      isProvisional: Boolean(artwork.isProvisional),
      isDemo: Boolean(artwork.isDemo),
      printSizes: artwork.printSizes ? artwork.printSizes.map((p) => ({ ...p })) : [],
    });
    setUploadError('');
    setUploadMeta('');
    setFormOpen(true);
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadMeta('');
    try {
      const processed = await processUploadedArtworkImage(file);
      setForm((prev) => ({ ...prev, imageUrl: processed.dataUrl }));
      const kb = Math.round(processed.estimatedBytes / 1024);
      setUploadMeta(
        `Loaded ${processed.naturalWidth} × ${processed.naturalHeight}px (aspect preserved, ~${kb} KB stored)`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Could not process that image file. Try a JPEG, PNG, or WebP.'
      );
    }
  };

  const addPrintSizeRow = () => {
    const nextRow: PrintSizeOption = {
      id: `print-${Date.now().toString(36)}`,
      label: 'Edition (16" × 20")',
      widthInches: 16,
      heightInches: 20,
      priceINR: 10000,
    };
    setForm((prev) => ({
      ...prev,
      printSizes: [...(prev.printSizes ?? []), nextRow],
    }));
  };

  const updatePrintSizeRow = (
    index: number,
    patch: Partial<PrintSizeOption>
  ) => {
    setForm((prev) => {
      const list = [...(prev.printSizes ?? [])];
      list[index] = { ...list[index], ...patch };
      return { ...prev, printSizes: list };
    });
  };

  const removePrintSizeRow = (index: number) => {
    setForm((prev) => ({
      ...prev,
      printSizes: (prev.printSizes ?? []).filter((_, i) => i !== index),
    }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return;

    const payload: ArtworkCreateInput = {
      ...form,
      title: form.title.trim(),
      slug: form.slug.trim(),
      category: form.category?.trim() || undefined,
      isProvisional: Boolean(form.isProvisional),
      isDemo: Boolean(form.isDemo),
      printSizes:
        form.status === 'print_edition' && form.printSizes?.length ? form.printSizes : undefined,
    };

    if (editingId) {
      artworkService.update(editingId, payload);
    } else {
      artworkService.create(payload);
    }
    reload();
    setFormOpen(false);
  };

  const handleMarkVerified = (art: Artwork) => {
    artworkService.update(art.id, { isProvisional: false });
    reload();
  };

  const handleDelete = (id: string, title: string) => {
    if (window.confirm(`Remove "${title}" from the studio catalogue?`)) {
      artworkService.remove(id);
      reload();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-2xl text-[#18181B]">
            Artwork Catalogue ({artworks.length})
          </h2>
          <p className="text-xs text-[#77716A]">
            Add original paintings, verify provisional details, organize collections, or configure print edition sizes.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 bg-[#18181B] px-4 py-2.5 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
        >
          <Plus className="h-4 w-4" />
          Add Artwork
        </button>
      </div>

      {provisionalCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[#C88424]/40 bg-[#FFF8EB] px-4 py-3 text-xs text-[#6B4610]">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#C88424]" />
            <span>
              <strong>{provisionalCount}</strong>{' '}
              {provisionalCount === 1 ? 'artwork has' : 'artworks have'} provisional metadata (titles, dimensions, years, or prices pending artist confirmation). Edit each entry or click Mark Verified once confirmed.
            </span>
          </div>
        </div>
      )}

      {storageWarning && (
        <div className="border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800">
          {storageWarning}
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="space-y-5 border border-[#B08D57]/50 bg-white p-6"
        >
          <div className="flex items-center justify-between border-b border-[#E7E3DC] pb-3">
            <h3 className="font-editorial text-xl text-[#18181B]">
              {editingId ? 'Edit Artwork' : 'Add New Artwork'}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1 text-[#77716A] hover:text-[#18181B]"
              aria-label="Close artwork editor"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Title *
              </label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Medium
              </label>
              <select
                value={form.medium}
                onChange={(e) =>
                  setForm((p) => ({ ...p, medium: e.target.value as ArtworkMedium }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              >
                {MEDIUM_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Availability Status
              </label>
              <select
                value={form.status}
                onChange={(e) =>
                  setForm((p) => ({ ...p, status: e.target.value as ArtworkStatus }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              >
                <option value="available">Available Original</option>
                <option value="sold">Sold</option>
                <option value="print_edition">Print Edition</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Width (inches)
              </label>
              <input
                type="number"
                step="0.25"
                min="1"
                required
                value={form.widthInches}
                onChange={(e) =>
                  setForm((p) => ({ ...p, widthInches: Number(e.target.value) }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Height (inches)
              </label>
              <input
                type="number"
                step="0.25"
                min="1"
                required
                value={form.heightInches}
                onChange={(e) =>
                  setForm((p) => ({ ...p, heightInches: Number(e.target.value) }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Depth (inches)
              </label>
              <input
                type="number"
                step="0.05"
                min="0.05"
                required
                value={form.depthInches}
                onChange={(e) =>
                  setForm((p) => ({ ...p, depthInches: Number(e.target.value) }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Base Price (INR ₹)
              </label>
              <input
                type="number"
                min="0"
                step="100"
                required
                value={form.basePriceINR}
                onChange={(e) =>
                  setForm((p) => ({ ...p, basePriceINR: Number(e.target.value) }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Year
              </label>
              <input
                type="number"
                min="1950"
                max="2035"
                value={form.year}
                onChange={(e) => setForm((p) => ({ ...p, year: Number(e.target.value) }))}
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div className="flex flex-wrap items-end gap-5 pb-2 lg:col-span-3">
              <label className="inline-flex items-center gap-2 text-xs text-[#18181B]">
                <input
                  type="checkbox"
                  checked={form.isStretchedCanvas}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, isStretchedCanvas: e.target.checked }))
                  }
                />
                Stretched Canvas
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[#18181B]">
                <input
                  type="checkbox"
                  checked={Boolean(form.featured)}
                  onChange={(e) => setForm((p) => ({ ...p, featured: e.target.checked }))}
                />
                Featured Hero
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[#18181B]">
                <input
                  type="checkbox"
                  checked={Boolean(form.isProvisional)}
                  onChange={(e) => setForm((p) => ({ ...p, isProvisional: e.target.checked }))}
                />
                Provisional Metadata (Unverified)
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-[#18181B]">
                <input
                  type="checkbox"
                  checked={Boolean(form.isDemo)}
                  onChange={(e) => setForm((p) => ({ ...p, isDemo: e.target.checked }))}
                />
                Demonstration Work
              </label>
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Category / Collection
              </label>
              <input
                type="text"
                list="artwork-collection-suggestions"
                value={form.category ?? ''}
                onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                placeholder="e.g. Historical Portraits"
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
              <datalist id="artwork-collection-suggestions">
                {categorySuggestions.map((cat) => (
                  <option key={cat} value={cat} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                URL Slug
              </label>
              <input
                type="text"
                value={form.slug}
                onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value }))}
                placeholder="auto-generated-from-title"
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Image URL, Upload & Aspect-Preserved Live Preview */}
          <div className="grid gap-4 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-6">
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Artwork Image URL (or upload)
              </label>
              <input
                type="text"
                value={form.imageUrl}
                onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))}
                placeholder="https://... or /artworks/... (leave blank for procedural fallback)"
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="flex cursor-pointer items-center justify-center gap-2 border border-[#18181B] bg-white px-3 py-2 text-xs font-medium tracking-[0.12em] text-[#18181B] uppercase hover:bg-[#FAF9F6]">
                <Upload className="h-3.5 w-3.5" />
                Upload Painting Image
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                />
              </label>
            </div>
            <div className="sm:col-span-2 flex justify-center border border-[#E7E3DC] bg-[#F5F2EB] p-2">
              <div className="h-16 w-20 flex items-center justify-center">
                <ArtworkImage
                  artwork={{
                    id: editingId || 'preview-draft',
                    title: form.title || 'Draft Preview',
                    medium: form.medium,
                    widthInches: form.widthInches,
                    heightInches: form.heightInches,
                    imageUrl: form.imageUrl,
                  }}
                />
              </div>
            </div>
          </div>
          {uploadMeta && <p className="text-xs text-[#2F6B48]">{uploadMeta}</p>}
          {uploadError && <p className="text-xs text-red-600">{uploadError}</p>}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Description
              </label>
              <textarea
                rows={3}
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Provenance
              </label>
              <textarea
                rows={3}
                value={form.provenance}
                onChange={(e) => setForm((p) => ({ ...p, provenance: e.target.value }))}
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>
          </div>

          {form.status === 'print_edition' && (
            <div className="space-y-3 border-t border-[#E7E3DC] pt-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium tracking-[0.12em] text-[#18181B] uppercase">
                  Print Edition Size Options
                </span>
                <button
                  type="button"
                  onClick={addPrintSizeRow}
                  className="border border-[#E7E3DC] px-3 py-1 text-xs hover:border-[#18181B]"
                >
                  + Add Size
                </button>
              </div>
              {(form.printSizes ?? []).map((ps, idx) => (
                <div key={ps.id} className="grid gap-2 sm:grid-cols-12 sm:items-center">
                  <input
                    type="text"
                    value={ps.label}
                    onChange={(e) => updatePrintSizeRow(idx, { label: e.target.value })}
                    placeholder="Label"
                    className="border border-[#E7E3DC] bg-[#FAF9F6] px-2.5 py-1.5 text-xs sm:col-span-5"
                  />
                  <input
                    type="number"
                    value={ps.widthInches}
                    onChange={(e) =>
                      updatePrintSizeRow(idx, { widthInches: Number(e.target.value) })
                    }
                    placeholder="W (in)"
                    className="border border-[#E7E3DC] bg-[#FAF9F6] px-2.5 py-1.5 text-xs sm:col-span-2"
                  />
                  <input
                    type="number"
                    value={ps.heightInches}
                    onChange={(e) =>
                      updatePrintSizeRow(idx, { heightInches: Number(e.target.value) })
                    }
                    placeholder="H (in)"
                    className="border border-[#E7E3DC] bg-[#FAF9F6] px-2.5 py-1.5 text-xs sm:col-span-2"
                  />
                  <input
                    type="number"
                    value={ps.priceINR}
                    onChange={(e) =>
                      updatePrintSizeRow(idx, { priceINR: Number(e.target.value) })
                    }
                    placeholder="Price ₹"
                    className="border border-[#E7E3DC] bg-[#FAF9F6] px-2.5 py-1.5 text-xs sm:col-span-2"
                  />
                  <button
                    type="button"
                    onClick={() => removePrintSizeRow(idx)}
                    className="text-xs text-red-600 hover:underline sm:col-span-1"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="border border-[#E7E3DC] px-4 py-2 text-xs uppercase"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="bg-[#18181B] px-5 py-2 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
            >
              {editingId ? 'Save Changes' : 'Create Artwork'}
            </button>
          </div>
        </form>
      )}

      {/* Catalogue Table / Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {artworks.map((art) => (
          <div
            key={art.id}
            className="flex min-w-0 flex-col justify-between border border-[#E7E3DC] bg-white p-4"
          >
            <div>
              <div className="flex items-start gap-3">
                <div className="w-20 shrink-0 border border-[#E7E3DC] bg-[#F5F2EB] p-1.5">
                  <ArtworkImage artwork={art} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={art.status} />
                    {art.isProvisional && (
                      <span className="border border-[#C88424]/45 bg-[#FFF8EB] px-1.5 py-0.5 text-[10px] font-medium tracking-[0.06em] text-[#8A5A12] uppercase">
                        Provisional
                      </span>
                    )}
                    {art.isDemo && (
                      <span className="border border-[#E7E3DC] bg-[#F5F2EB] px-1.5 py-0.5 text-[10px] tracking-[0.06em] text-[#77716A] uppercase">
                        Demo
                      </span>
                    )}
                  </div>
                  <h3 className="font-editorial truncate text-lg text-[#18181B]">{art.title}</h3>
                  <p className="text-xs text-[#77716A]">
                    {art.medium} · {formatDimensions(art.widthInches, art.heightInches)} · {art.year}
                  </p>
                  {art.category && (
                    <p className="mt-0.5 text-[11px] tracking-[0.06em] text-[#77716A] uppercase">
                      {art.category}
                    </p>
                  )}
                  <p className="mt-1 text-sm font-medium text-[#18181B]">
                    {formatINR(art.basePriceINR)}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#E7E3DC] pt-3">
              {art.isProvisional && (
                <button
                  type="button"
                  onClick={() => handleMarkVerified(art)}
                  className="inline-flex items-center gap-1 border border-[#2F6B48]/40 bg-[#EFF7F2] px-2.5 py-1.5 text-xs text-[#2F6B48] hover:border-[#2F6B48]"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  Mark Verified
                </button>
              )}
              <button
                type="button"
                onClick={() => openEdit(art)}
                className="inline-flex items-center gap-1 border border-[#E7E3DC] px-3 py-1.5 text-xs text-[#18181B] hover:border-[#18181B]"
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
              <button
                type="button"
                onClick={() => handleDelete(art.id, art.title)}
                className="inline-flex items-center gap-1 border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3 w-3" />
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
