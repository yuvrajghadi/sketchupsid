import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  FileText,
  Pencil,
  Plus,
  Send,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { JournalCreateInput, JournalEntry, JournalStatus } from '../../types/journal';
import { journalService } from '../../services/journalService';
import { getStorageHealth } from '../../services/storageService';
import { processUploadedArtworkImage } from '../../utils/imageUtils';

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
  const [entries, setEntries] = useState<JournalEntry[]>(() => journalService.list());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState(false);
  const [form, setForm] = useState<JournalFormState>(EMPTY_JOURNAL_FORM);
  const [uploadError, setUploadError] = useState('');
  const [uploadMeta, setUploadMeta] = useState('');
  const [storageWarning, setStorageWarning] = useState<string | null>(
    () => getStorageHealth().quotaWarning
  );

  const reload = () => {
    setEntries(journalService.list());
    setStorageWarning(getStorageHealth().quotaWarning);
  };

  const counts = useMemo(() => {
    const published = entries.filter((e) => e.status === 'published').length;
    return { published, drafts: entries.length - published };
  }, [entries]);

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_JOURNAL_FORM);
    setPreviewMode(false);
    setUploadError('');
    setUploadMeta('');
    setFormOpen(true);
  };

  const openEdit = (entry: JournalEntry) => {
    setEditingId(entry.id);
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
    setFormOpen(true);
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadMeta('');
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

  const persistEntry = (targetStatus: JournalStatus) => {
    if (!form.title.trim() || !form.excerpt.trim() || !form.content.trim()) return;
    const tags = form.tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const payload: JournalCreateInput = {
      title: form.title.trim(),
      slug: form.slug.trim(),
      excerpt: form.excerpt.trim(),
      content: form.content.trim(),
      coverImageUrl: form.coverImageUrl.trim() || undefined,
      status: targetStatus,
      tags,
    };

    if (editingId) {
      journalService.update(editingId, payload);
    } else {
      journalService.create(payload);
    }
    reload();
    setFormOpen(false);
    setPreviewMode(false);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    persistEntry(form.status);
  };

  const handleTogglePublish = (entry: JournalEntry) => {
    if (entry.status === 'published') {
      journalService.unpublish(entry.id);
    } else {
      journalService.publish(entry.id);
    }
    reload();
  };

  const handleDelete = (entry: JournalEntry) => {
    if (window.confirm(`Remove journal entry "${entry.title}"?`)) {
      journalService.remove(entry.id);
      reload();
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
                onClick={() => setFormOpen(false)}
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
                    onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value }))}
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
              onClick={() => setFormOpen(false)}
              className="border border-[#E7E3DC] px-4 py-2 text-xs uppercase"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => persistEntry('draft')}
              className="border border-[#18181B] bg-white px-4 py-2 text-xs font-medium tracking-[0.12em] text-[#18181B] uppercase hover:bg-[#FAF9F6]"
            >
              Save as Draft
            </button>
            <button
              type="button"
              onClick={() => persistEntry('published')}
              className="inline-flex items-center gap-1.5 bg-[#18181B] px-5 py-2 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
            >
              <Send className="h-3.5 w-3.5" />
              Publish Entry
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
