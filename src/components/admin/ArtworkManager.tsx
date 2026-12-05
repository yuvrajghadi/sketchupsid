import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkMedium,
  ArtworkStatus,
  PrintSizeOption,
} from '../../types/artwork';
import { artworkService } from '../../services/artworkService';
import { readImageFileAsDataUrl } from '../../utils/imageUtils';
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

const EMPTY_FORM: ArtworkCreateInput = {
  title: '',
  slug: '',
  artistName: 'sketchupsid',
  medium: 'Oil on Canvas',
  year: new Date().getFullYear(),
  widthInches: 24,
  heightInches: 30,
  depthInches: 1.5,
  basePriceINR: 35000,
  status: 'available',
  isStretchedCanvas: true,
  imageUrl: '',
  description: '',
  provenance: 'Direct from the artist studio.',
  featured: false,
  printSizes: [],
};

export function ArtworkManager() {
  const [artworks, setArtworks] = useState<Artwork[]>(() => artworkService.list());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ArtworkCreateInput>(EMPTY_FORM);
  const [uploadError, setUploadError] = useState('');

  const reload = () => setArtworks(artworkService.list());

  const openCreate = () => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, printSizes: [] });
    setUploadError('');
    setFormOpen(true);
  };

  const openEdit = (artwork: Artwork) => {
    setEditingId(artwork.id);
    setForm({
      ...artwork,
      printSizes: artwork.printSizes ? artwork.printSizes.map((p) => ({ ...p })) : [],
    });
    setUploadError('');
    setFormOpen(true);
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    try {
      const dataUrl = await readImageFileAsDataUrl(file);
      setForm((prev) => ({ ...prev, imageUrl: dataUrl }));
    } catch {
      setUploadError('Could not process that image file. Try a JPEG or PNG.');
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
            Add original paintings, mark pieces sold, or configure archival print edition sizes.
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

            <div className="flex items-end gap-5 pb-2">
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
            </div>
          </div>

          {/* Image URL or Upload */}
          <div className="grid gap-4 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-8">
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Artwork Image URL (or upload below)
              </label>
              <input
                type="text"
                value={form.imageUrl}
                onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))}
                placeholder="https://... (leave blank for procedural preview fallback)"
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
          </div>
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
                  <StatusBadge status={art.status} className="mb-1.5" />
                  <h3 className="font-editorial truncate text-lg text-[#18181B]">{art.title}</h3>
                  <p className="text-xs text-[#77716A]">
                    {art.medium} · {formatDimensions(art.widthInches, art.heightInches)}
                  </p>
                  <p className="mt-1 text-sm font-medium text-[#18181B]">
                    {formatINR(art.basePriceINR)}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2 border-t border-[#E7E3DC] pt-3">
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
