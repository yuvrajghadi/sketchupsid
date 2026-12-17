import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { JournalCreateInput, JournalEntry, JournalStatus } from '../../types/journal';
import { getRepositoryProvider } from '../../repositories';
import { isRepositoryError } from '../../repositories/errors';
import { extractCanonicalEditorialPathFromUrlOrPath } from '../../utils/editorialPathUtils';
import {
  encodeImageFileToSingleWebp,
  processUploadedArtworkImage,
} from '../../utils/imageUtils';

interface JournalFormState {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  coverImageUrl: string;
  status: JournalStatus;
  tagsInput: string;
}

const EMPTY_JOURNAL_FORM: JournalFormState = {
  title: '',
  slug: '',
  excerpt: '',
  content: '',
  coverImageUrl: '',
  status: 'draft',
  tagsInput: '',
};

function formatJournalDate(iso?: string): string {
  if (!iso) return 'Unpublished';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unpublished';
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function JournalManager() {
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingInitialSlug, setEditingInitialSlug] = useState<string>('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [editingInitialCoverUrl, setEditingInitialCoverUrl] = useState<string>('');
  const [pendingCoverFile, setPendingCoverFile] = useState<File | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [form, setForm] = useState<JournalFormState>(EMPTY_JOURNAL_FORM);
  const [uploadError, setUploadError] = useState('');
  const [uploadMeta, setUploadMeta] = useState('');
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [cleanupWarning, setCleanupWarning] = useState<{
    message: string;
    retryPath: string | null;
  } | null>(null);
  const [isRetryingCleanup, setIsRetryingCleanup] = useState(false);
  const requestIdRef = useRef(0);
  const objectPreviewUrlRef = useRef<string | null>(null);
  const cleanupInFlightPathsRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);

  const clearPendingObjectUrl = useCallback(() => {
    if (objectPreviewUrlRef.current && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectPreviewUrlRef.current);
      objectPreviewUrlRef.current = null;
    }
  }, []);

  const cleanupObsoleteCover = useCallback(
    async (obsoletePath: string, context: 'updated' | 'deleted' = 'updated') => {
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
              context === 'deleted'
                ? 'Entry removed cleanly. The cover image remains preserved because another record still references it.'
                : 'Entry updated cleanly. The previous cover image remains preserved because another record still references it.',
            retryPath: null,
          });
          return;
        }
        const reason =
          err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
            ? err.message
            : 'Storage cleanup failed.';
        setCleanupWarning({
          message:
            context === 'deleted'
              ? `Entry removed cleanly, but removing its cover image failed (${reason}).`
              : `Entry updated cleanly, but removing the superseded cover image failed (${reason}).`,
          retryPath: obsoletePath,
        });
      } finally {
        cleanupInFlightPathsRef.current.delete(obsoletePath);
        if (isMountedRef.current) {
          setIsRetryingCleanup(false);
        }
      }
    },
    []
  );

  const reload = useCallback(async (): Promise<boolean> => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const provider = getRepositoryProvider();
      const [items, health] = await Promise.all([
        provider.journal.getAll(),
        provider.getHealth(),
      ]);
      if (requestId !== requestIdRef.current) return false;
      setEntries(items);
      setStorageWarning(health.quotaWarning);
      return true;
    } catch (err) {
      if (requestId !== requestIdRef.current) return false;
      setLoadError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to load journal entries.'
      );
      return false;
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    void reload();
    return () => {
      isMountedRef.current = false;
      requestIdRef.current += 1;
      clearPendingObjectUrl();
    };
  }, [clearPendingObjectUrl, reload]);

  const counts = useMemo(() => {
    const published = entries.filter((e) => e.status === 'published').length;
    return { published, drafts: entries.length - published };
  }, [entries]);

  const openCreate = () => {
    clearPendingObjectUrl();
    setEditingId(null);
    setEditingInitialSlug('');
    setSlugTouched(false);
    setEditingInitialCoverUrl('');
    setPendingCoverFile(null);
    setForm(EMPTY_JOURNAL_FORM);
    setPreviewMode(false);
    setUploadError('');
    setUploadMeta('');
    setActionError(null);
    setFormOpen(true);
  };

  const openEdit = (entry: JournalEntry) => {
    clearPendingObjectUrl();
    setEditingId(entry.id);
    setEditingInitialSlug(entry.slug ?? '');
    setSlugTouched(false);
    setEditingInitialCoverUrl(entry.coverImageUrl ?? '');
    setPendingCoverFile(null);
    setForm({
      title: entry.title,
      slug: entry.slug,
      excerpt: entry.excerpt,
      content: entry.content,
      coverImageUrl: entry.coverImageUrl ?? '',
      status: entry.status,
      tagsInput: entry.tags?.join(', ') ?? '',
    });
    setPreviewMode(false);
    setUploadError('');
    setUploadMeta('');
    setActionError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    clearPendingObjectUrl();
    setPendingCoverFile(null);
    setSlugTouched(false);
    setUploadError('');
    setUploadMeta('');
    setActionError(null);
    setPreviewMode(false);
    setFormOpen(false);
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadMeta('');

    const provider = getRepositoryProvider();
    if (provider.kind !== 'local' && provider.storage) {
      if (file.type && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type.toLowerCase())) {
        setUploadError('Unsupported file type. Only JPEG, PNG, and WebP images are permitted.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setUploadError('Cover image file exceeds the 15 MiB limit.');
        return;
      }
      clearPendingObjectUrl();
      setPendingCoverFile(file);
      const kb = Math.max(1, Math.round(file.size / 1024));
      if (typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(file);
        objectPreviewUrlRef.current = objectUrl;
        setForm((prev) => ({ ...prev, coverImageUrl: objectUrl }));
      }
      setUploadMeta(
        `Ready for Supabase editorial WebP upload (${file.name}, ~${kb} KB). Encoded to WebP on save.`
      );
      return;
    }

    try {
      const processed = await processUploadedArtworkImage(file, 1400);
      setForm((prev) => ({ ...prev, coverImageUrl: processed.dataUrl }));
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

  const persistEntry = async (targetStatus: JournalStatus) => {
    if (isSaving) return;
    if (!form.title.trim() || !form.excerpt.trim() || !form.content.trim()) {
      setActionError('Title, summary excerpt, and article content are required.');
      return;
    }

    setIsSaving(true);
    setActionError(null);
    setUploadError('');

    try {
      const provider = getRepositoryProvider();
      const isRemoteStorageMode = provider.kind !== 'local' && Boolean(provider.storage);

      // Encode editorial WebP derivative BEFORE creating DB row so encoding failure prevents partial rows
      const preparedCover =
        pendingCoverFile && isRemoteStorageMode
          ? await encodeImageFileToSingleWebp(pendingCoverFile, 1400)
          : null;

      const tags = form.tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const trimmedCover = form.coverImageUrl.trim();
      let safeCoverUrl: string | undefined = trimmedCover || undefined;
      if (provider.kind !== 'local') {
        if (pendingCoverFile || trimmedCover.startsWith('blob:') || trimmedCover.startsWith('data:')) {
          safeCoverUrl = undefined;
        } else if (editingId && trimmedCover === editingInitialCoverUrl.trim()) {
          safeCoverUrl = undefined;
        }
      }

      const trimmedSlug = form.slug.trim();
      const explicitSlug =
        editingId !== null
          ? trimmedSlug || (editingInitialSlug || slugTouched ? '' : undefined)
          : slugTouched || trimmedSlug
            ? trimmedSlug
            : undefined;

      const payload: JournalCreateInput = {
        title: form.title.trim(),
        ...(explicitSlug !== undefined ? { slug: explicitSlug } : {}),
        excerpt: form.excerpt.trim(),
        content: form.content.trim(),
        ...(safeCoverUrl !== undefined
          ? { coverImageUrl: safeCoverUrl }
          : editingId && !pendingCoverFile && trimmedCover === ''
            ? { coverImageUrl: '' }
            : {}),
        status: targetStatus,
        tags,
      };

      const wasCreating = !editingId;
      const previousCoverPath = editingId
        ? extractCanonicalEditorialPathFromUrlOrPath(editingInitialCoverUrl)
        : null;
      let committedCoverPath = previousCoverPath;
      if (editingId && !pendingCoverFile) {
        if (trimmedCover === '') {
          committedCoverPath = null;
        } else if (safeCoverUrl !== undefined) {
          committedCoverPath = extractCanonicalEditorialPathFromUrlOrPath(safeCoverUrl);
        }
      }

      const saved = editingId
        ? await provider.journal.update(editingId, payload)
        : await provider.journal.create(payload);

      if (wasCreating) {
        // Retain newly created entry ID & resolved slug cleanly so retry resumes without duplicates or accidental loss.
        setEditingId(saved.id);
        setEditingInitialSlug(saved.slug);
        setSlugTouched(false);
        setForm((prev) => ({
          ...prev,
          slug: saved.slug || prev.slug,
          status: saved.status,
        }));
      }

      if (pendingCoverFile && preparedCover && provider.storage) {
        let uploadedPath: string | null = null;
        try {
          const uploaded = await provider.storage.uploadEditorialMedia({
            scope: 'journal',
            entryId: saved.id,
            webpBlob: preparedCover.webpBlob,
          });
          uploadedPath = uploaded.publicPath;

          const withCover = await provider.journal.update(saved.id, {
            coverImageUrl: uploaded.publicPath,
          });
          const committedCover = withCover.coverImageUrl || uploaded.publicUrl || uploaded.publicPath;
          committedCoverPath =
            extractCanonicalEditorialPathFromUrlOrPath(withCover.coverImageUrl ?? uploaded.publicPath) ??
            uploaded.publicPath;
          setEditingInitialCoverUrl(committedCover);
          setForm((prev) => ({
            ...prev,
            coverImageUrl: committedCover,
            slug: withCover.slug || saved.slug || prev.slug,
            status: withCover.status,
          }));
          clearPendingObjectUrl();
          setPendingCoverFile(null);
        } catch (uploadErr) {
          if (uploadedPath && provider.storage.deleteEditorialMedia) {
            await provider.storage.deleteEditorialMedia(uploadedPath).catch(() => undefined);
          }
          await reload();
          const reason =
            uploadErr && typeof uploadErr === 'object' && 'message' in uploadErr && typeof uploadErr.message === 'string'
              ? uploadErr.message
              : 'Cover upload failed.';
          throw new Error(
            wasCreating
              ? `Journal entry saved (slug: "${saved.slug}"), but cover upload failed (${reason}). Retry saving to complete without creating duplicates.`
              : `Journal changes saved, but cover image update failed (${reason}). Existing cover image remains preserved.`
          );
        }
      }

      clearPendingObjectUrl();
      setPendingCoverFile(null);
      setSlugTouched(false);
      if (previousCoverPath && previousCoverPath !== committedCoverPath) {
        await cleanupObsoleteCover(previousCoverPath);
      }
      const refreshed = await reload();
      setFormOpen(false);
      setPreviewMode(false);
      if (!refreshed) {
        setActionError(
          'Journal entry was saved, but refreshing the list failed. Click Retry above to reload.'
        );
      }
    } catch (err) {
      setActionError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to save journal entry.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void persistEntry(form.status);
  };

  const handleTogglePublish = async (entry: JournalEntry) => {
    if (isSaving) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const provider = getRepositoryProvider();
      if (entry.status === 'published') {
        await provider.journal.unpublish(entry.id);
      } else {
        await provider.journal.publish(entry.id);
      }
      await reload();
    } catch (err) {
      setActionError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to update journal publish state.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (entry: JournalEntry) => {
    if (isSaving) return;
    if (!window.confirm(`Remove journal entry "${entry.title}"?`)) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const provider = getRepositoryProvider();
      const obsoleteCoverPath = extractCanonicalEditorialPathFromUrlOrPath(entry.coverImageUrl);
      await provider.journal.delete(entry.id);
      if (editingId === entry.id) {
        closeForm();
      }
      if (obsoleteCoverPath) {
        await cleanupObsoleteCover(obsoleteCoverPath, 'deleted');
      }
      await reload();
    } catch (err) {
      setActionError(
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Failed to remove journal entry.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const previewTags = form.tagsInput
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-2xl text-[#18181B]">
            Studio Journal ({entries.length})
          </h2>
          <p className="text-xs text-[#77716A]">
            {counts.published} published · {counts.drafts} drafts. Only published entries appear
            publicly on /journal and the homepage.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 bg-[#18181B] px-4 py-2.5 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
        >
          <Plus className="h-4 w-4" />
          New Journal Entry
        </button>
      </div>

      {storageWarning && (
        <div className="border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800">
          {storageWarning}
        </div>
      )}

      {actionError && (
        <div className="border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          {actionError}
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
                onClick={() => void cleanupObsoleteCover(cleanupWarning.retryPath!)}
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

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => {
              setActionError(null);
              void reload();
            }}
            className="inline-flex items-center gap-1 border border-red-400 px-3 py-1 font-mono text-[11px] uppercase"
          >
            <RefreshCw className="h-3 w-3" /> Retry
          </button>
        </div>
      )}

      {loading && entries.length === 0 && (
        <div className="border border-[#E7E3DC] bg-white px-4 py-8 text-center font-mono text-xs text-[#77716A] uppercase">
          Loading Journal Entries…
        </div>
      )}

      {formOpen && (
        <form
          onSubmit={handleSubmit}
          className="space-y-5 border border-[#B08D57]/50 bg-white p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E3DC] pb-3">
            <h3 className="font-editorial text-xl text-[#18181B]">
              {editingId ? 'Edit Journal Entry' : 'New Journal Entry'}
            </h3>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewMode((prev) => !prev)}
                className="inline-flex items-center gap-1.5 border border-[#E7E3DC] px-3 py-1.5 text-xs text-[#18181B] hover:border-[#18181B]"
              >
                <Eye className="h-3.5 w-3.5" />
                {previewMode ? 'Back to Editor' : 'Preview Entry'}
              </button>
              <button
                type="button"
                onClick={closeForm}
                className="p-1 text-[#77716A] hover:text-[#18181B]"
                aria-label="Close journal editor"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {previewMode ? (
            <div className="space-y-5 border border-[#E7E3DC] bg-[#F4EBDD] p-6">
              <div className="flex items-center gap-3 font-mono text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                <span className="border border-[#171717]/25 px-2 py-0.5 text-[#171717]">
                  Preview ({form.status})
                </span>
                {previewTags.length > 0 && <span>{previewTags.join(' · ')}</span>}
              </div>
              <h4 className="font-serif text-3xl font-light text-[#171717] sm:text-4xl">
                {form.title || 'Untitled Entry'}
              </h4>
              <p className="font-serif text-lg text-[#171717]/80">
                {form.excerpt || 'Short excerpt preview...'}
              </p>
              {form.coverImageUrl && (
                <div className="flex justify-center bg-[#E8DFD0] p-4">
                  <img
                    src={form.coverImageUrl}
                    alt={form.title || 'Cover preview'}
                    className="max-h-80 w-auto max-w-full object-contain"
                  />
                </div>
              )}
              <div className="space-y-4 border-t border-[#171717]/15 pt-4 text-sm leading-relaxed text-[#171717]">
                {(form.content || 'Article body preview...')
                  .split(/\n\s*\n/)
                  .map((para, i) => (
                    <p key={i}>{para}</p>
                  ))}
              </div>
            </div>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                    Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.title}
                    onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                    placeholder="Studio update or work-in-progress reflection"
                    className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                    Status
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, status: e.target.value as JournalStatus }))
                    }
                    className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
                  >
                    <option value="draft">Draft (Hidden from Public)</option>
                    <option value="published">Published (Visible Publicly)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                    URL Slug
                  </label>
                  <input
                    type="text"
                    value={form.slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setForm((p) => ({ ...p, slug: e.target.value }));
                    }}
                    placeholder="auto-generated-from-title"
                    className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                    Tags (comma-separated, optional)
                  </label>
                  <input
                    type="text"
                    value={form.tagsInput}
                    onChange={(e) => setForm((p) => ({ ...p, tagsInput: e.target.value }))}
                    placeholder="e.g. Studio Notes, Portrait Study"
                    className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                  Excerpt *
                </label>
                <textarea
                  rows={2}
                  required
                  value={form.excerpt}
                  onChange={(e) => setForm((p) => ({ ...p, excerpt: e.target.value }))}
                  placeholder="Brief 1-2 sentence summary shown on the journal index..."
                  className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                  Article Content *
                </label>
                <textarea
                  rows={7}
                  required
                  value={form.content}
                  onChange={(e) => setForm((p) => ({ ...p, content: e.target.value }))}
                  placeholder="Write your journal entry. Separate paragraphs with a blank line."
                  className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-12 sm:items-end">
                <div className="sm:col-span-6">
                  <label className="block text-[11px] font-medium tracking-[0.12em] text-[#77716A] uppercase">
                    Optional Cover Image URL (or upload)
                  </label>
                  <input
                    type="text"
                    value={form.coverImageUrl}
                    onChange={(e) => setForm((p) => ({ ...p, coverImageUrl: e.target.value }))}
                    placeholder="https://... or /artworks/..."
                    className="mt-1 w-full border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-4 flex gap-2">
                  <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 border border-[#18181B] bg-white px-3 py-2 text-xs font-medium tracking-[0.12em] text-[#18181B] uppercase hover:bg-[#FAF9F6]">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Cover
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleCoverUpload}
                      className="hidden"
                    />
                  </label>
                  {form.coverImageUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        clearPendingObjectUrl();
                        setPendingCoverFile(null);
                        setForm((p) => ({ ...p, coverImageUrl: '' }));
                        setUploadMeta('');
                      }}
                      className="border border-red-200 px-3 py-2 text-xs text-red-700 hover:bg-red-50"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="sm:col-span-2 flex justify-center border border-[#E7E3DC] bg-[#F5F2EB] p-2">
                  {form.coverImageUrl ? (
                    <img
                      src={form.coverImageUrl}
                      alt="Cover preview"
                      className="max-h-16 w-auto max-w-full object-contain"
                    />
                  ) : (
                    <span className="py-4 text-[10px] text-[#77716A] uppercase">No Cover</span>
                  )}
                </div>
              </div>
              {uploadMeta && <p className="text-xs text-[#2F6B48]">{uploadMeta}</p>}
              {uploadError && <p className="text-xs text-red-600">{uploadError}</p>}
            </>
          )}

          <div className="flex flex-wrap justify-end gap-3 border-t border-[#E7E3DC] pt-4">
            <button
              type="button"
              disabled={isSaving}
              onClick={closeForm}
              className="border border-[#E7E3DC] px-4 py-2 text-xs uppercase disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void persistEntry('draft')}
              className="border border-[#18181B] bg-white px-4 py-2 text-xs font-medium tracking-[0.12em] text-[#18181B] uppercase hover:bg-[#FAF9F6] disabled:opacity-50"
            >
              {isSaving ? 'Saving…' : 'Save as Draft'}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void persistEntry('published')}
              className="inline-flex items-center gap-1.5 bg-[#18181B] px-5 py-2 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57] disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {isSaving ? 'Saving…' : 'Publish Entry'}
            </button>
          </div>
        </form>
      )}

      {entries.length === 0 ? (
        <div className="border border-dashed border-[#E7E3DC] bg-white p-10 text-center">
          <FileText className="mx-auto h-7 w-7 text-[#77716A]" />
          <h3 className="font-editorial mt-3 text-xl text-[#18181B]">
            No Studio Journal Entries Yet
          </h3>
          <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#77716A]">
            The journal starts empty until Siddhesh provides real studio notes or essays. Create a
            draft first and publish when ready.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="flex min-w-0 flex-col justify-between border border-[#E7E3DC] bg-white p-4"
            >
              <div>
                <div className="flex items-start gap-3">
                  {entry.coverImageUrl && (
                    <div className="w-20 shrink-0 border border-[#E7E3DC] bg-[#F5F2EB] p-1">
                      <img
                        src={entry.coverImageUrl}
                        alt={entry.title}
                        className="h-auto max-h-20 w-full object-contain"
                      />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <span
                      className={`inline-block border px-1.5 py-0.5 text-[10px] font-medium tracking-[0.08em] uppercase ${
                        entry.status === 'published'
                          ? 'border-[#2F6B48]/40 bg-[#EFF7F2] text-[#2F6B48]'
                          : 'border-[#C88424]/45 bg-[#FFF8EB] text-[#8A5A12]'
                      }`}
                    >
                      {entry.status}
                    </span>
                    <h3 className="font-editorial mt-1.5 truncate text-lg text-[#18181B]">
                      {entry.title}
                    </h3>
                    <p className="text-[11px] text-[#77716A]">
                      /journal/{entry.slug} ·{' '}
                      {entry.status === 'published'
                        ? formatJournalDate(entry.publishedAt)
                        : `Updated ${formatJournalDate(entry.updatedAt)}`}
                    </p>
                  </div>
                </div>
                <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-[#77716A]">
                  {entry.excerpt}
                </p>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-[#E7E3DC] pt-3">
                <button
                  type="button"
                  onClick={() => handleTogglePublish(entry)}
                  className="inline-flex items-center gap-1 border border-[#E7E3DC] px-2.5 py-1.5 text-xs text-[#18181B] hover:border-[#18181B]"
                >
                  {entry.status === 'published' ? (
                    <>
                      <EyeOff className="h-3 w-3" />
                      Unpublish
                    </>
                  ) : (
                    <>
                      <Send className="h-3 w-3" />
                      Publish
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(entry)}
                  className="inline-flex items-center gap-1 border border-[#E7E3DC] px-3 py-1.5 text-xs text-[#18181B] hover:border-[#18181B]"
                >
                  <Pencil className="h-3 w-3" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(entry)}
                  className="inline-flex items-center gap-1 border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-3 w-3" />
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
