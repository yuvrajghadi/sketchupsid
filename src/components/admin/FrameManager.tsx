import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type {
  FrameCreateInput,
  FrameMolding,
  FrameStyle,
  GrainPattern,
} from '../../types/framing';
import { getRepositoryProvider } from '../../repositories';
import { formatINR } from '../../utils/formatCurrency';

const FRAME_STYLES: FrameStyle[] = [
  'Canvas Floater',
  'Classic Gold',
  'Natural Oak',
  'Matte Black',
  'Walnut Gallery',
  'Ornate Heritage',
];

const GRAIN_PATTERNS: { value: GrainPattern; label: string }[] = [
  { value: 'floater-timber', label: 'Floater Timber' },
  { value: 'wood-oak', label: 'Natural Oak Grain' },
  { value: 'wood-walnut', label: 'Walnut Grain' },
  { value: 'metallic-gold', label: 'Brushed Metallic Gold' },
  { value: 'matte-solid', label: 'Architectural Matte' },
  { value: 'ornate-carved', label: 'Ornate Carved Relief' },
];

const EMPTY_FRAME: FrameCreateInput = {
  sku: '',
  name: '',
  style: 'Natural Oak',
  borderWidthInches: 1.5,
  depthInches: 1.25,
  pricePerRunningFootINR: 380,
  primaryColorHex: '#C9AA80',
  secondaryColorHex: '#9C7B52',
  grainPattern: 'wood-oak',
  isFloater: false,
  compatibleWithCanvas: true,
  description: '',
};

export function FrameManager() {
  const [frames, setFrames] = useState<FrameMolding[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FrameCreateInput>(EMPTY_FRAME);
  const requestIdRef = useRef(0);

  const reload = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const provider = getRepositoryProvider();
      const items = await provider.frames.getAll();
      if (requestId !== requestIdRef.current) return;
      setFrames(items);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setLoadError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to load frame mouldings.'
      );
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      requestIdRef.current += 1;
    };
  }, [reload]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FRAME);
    setActionError(null);
    setFormOpen(true);
  };

  const openEdit = (frame: FrameMolding) => {
    setEditingId(frame.id);
    setForm({ ...frame });
    setActionError(null);
    setFormOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (!form.name.trim() || !form.sku.trim()) {
      setActionError('Frame name and SKU are required.');
      return;
    }

    setIsSaving(true);
    setActionError(null);
    try {
      const provider = getRepositoryProvider();
      if (editingId) {
        await provider.frames.update(editingId, form);
      } else {
        await provider.frames.create(form);
      }
      await reload();
      setFormOpen(false);
    } catch (err) {
      setActionError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to save frame moulding.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (isSaving) return;
    if (!window.confirm(`Delete frame moulding "${name}"?`)) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const provider = getRepositoryProvider();
      await provider.frames.delete(id);
      await reload();
    } catch (err) {
      setActionError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to delete frame moulding.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-2xl text-[#18181B]">
            Frame Mouldings ({frames.length})
          </h2>
          <p className="text-xs text-[#77716A]">
            Manage SKUs, moulding border widths, depths, pricing per running foot, and finishes.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 bg-[#18181B] px-4 py-2.5 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
        >
          <Plus className="h-4 w-4" />
          Add Frame Moulding
        </button>
      </div>

      {actionError && (
        <div className="border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          {actionError}
        </div>
      )}

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void reload()}
            className="inline-flex items-center gap-1 border border-red-400 px-3 py-1 font-mono text-[11px] uppercase"
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        </div>
      )}

      {loading && frames.length === 0 && (
        <div className="border border-[#E7E3DC] bg-white px-4 py-8 text-center font-mono text-xs text-[#77716A] uppercase">
          Loading Frame Mouldings…
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 border border-[#B08D57]/50 bg-white p-6"
        >
          <div className="flex items-center justify-between border-b border-[#E7E3DC] pb-3">
            <h3 className="font-editorial text-xl text-[#18181B]">
              {editingId ? 'Edit Frame Moulding' : 'New Frame Moulding'}
            </h3>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="p-1 text-[#77716A] hover:text-[#18181B]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Frame Name *
              </label>
              <input
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                SKU *
              </label>
              <input
                type="text"
                required
                value={form.sku}
                onChange={(e) => setForm((p) => ({ ...p, sku: e.target.value.toUpperCase() }))}
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Style
              </label>
              <select
                value={form.style}
                onChange={(e) => {
                  const style = e.target.value as FrameStyle;
                  setForm((p) => ({
                    ...p,
                    style,
                    isFloater: style === 'Canvas Floater' ? true : p.isFloater,
                  }));
                }}
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              >
                {FRAME_STYLES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Finish / Grain Pattern
              </label>
              <select
                value={form.grainPattern}
                onChange={(e) =>
                  setForm((p) => ({ ...p, grainPattern: e.target.value as GrainPattern }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              >
                {GRAIN_PATTERNS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Face Width (in)
              </label>
              <input
                type="number"
                step="0.1"
                min="0.25"
                required
                value={form.borderWidthInches}
                onChange={(e) =>
                  setForm((p) => ({ ...p, borderWidthInches: Number(e.target.value) }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Depth (in)
              </label>
              <input
                type="number"
                step="0.1"
                min="0.5"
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
                Price / Running Ft (₹)
              </label>
              <input
                type="number"
                min="0"
                step="10"
                required
                value={form.pricePerRunningFootINR}
                onChange={(e) =>
                  setForm((p) => ({ ...p, pricePerRunningFootINR: Number(e.target.value) }))
                }
                className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
              />
            </div>

            <div className="flex items-end gap-4 pb-2">
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-[#77716A] uppercase">Primary</label>
                <input
                  type="color"
                  value={form.primaryColorHex}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, primaryColorHex: e.target.value }))
                  }
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] text-[#77716A] uppercase">Secondary</label>
                <input
                  type="color"
                  value={form.secondaryColorHex}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, secondaryColorHex: e.target.value }))
                  }
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <label className="inline-flex items-center gap-2 text-xs text-[#18181B]">
              <input
                type="checkbox"
                checked={form.isFloater}
                onChange={(e) => setForm((p) => ({ ...p, isFloater: e.target.checked }))}
              />
              Canvas Floater Profile (disables matboard, shows 0.25&quot; shadow gap)
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-[#18181B]">
              <input
                type="checkbox"
                checked={form.compatibleWithCanvas}
                onChange={(e) =>
                  setForm((p) => ({ ...p, compatibleWithCanvas: e.target.checked }))
                }
              />
              Compatible with Stretched Canvas
            </label>
          </div>

          <div className="flex flex-wrap justify-end gap-3 pt-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setFormOpen(false)}
              className="min-h-[40px] border border-[#E7E3DC] px-4 py-2 text-xs uppercase disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[40px] bg-[#18181B] px-5 py-2 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57] disabled:opacity-50"
            >
              {isSaving ? 'Saving…' : editingId ? 'Save Frame' : 'Create Frame'}
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {frames.map((frame) => (
          <div
            key={frame.id}
            className="flex flex-col justify-between border border-[#E7E3DC] bg-white p-4"
          >
            <div className="flex items-start gap-3">
              <div
                className="h-14 w-14 shrink-0 border border-black/20"
                style={{
                  background: `linear-gradient(135deg, ${frame.primaryColorHex}, ${frame.secondaryColorHex})`,
                }}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] tracking-[0.12em] text-[#77716A] uppercase">
                  {frame.sku} · {frame.style}
                </p>
                <h3 className="font-editorial truncate text-lg text-[#18181B]">{frame.name}</h3>
                <p className="mt-1 text-xs text-[#77716A]">
                  {frame.borderWidthInches}&quot; width · {frame.depthInches}&quot; depth ·{' '}
                  {frame.isFloater ? 'Floater' : 'Traditional'}
                </p>
                <p className="mt-1 text-sm font-medium text-[#18181B]">
                  {formatINR(frame.pricePerRunningFootINR)} / running ft
                </p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-[#E7E3DC] pt-3">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => openEdit(frame)}
                className="inline-flex min-h-[38px] items-center gap-1 border border-[#E7E3DC] px-3 py-1.5 text-xs hover:border-[#18181B] disabled:opacity-50"
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleDelete(frame.id, frame.name)}
                className="inline-flex min-h-[38px] items-center gap-1 border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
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
