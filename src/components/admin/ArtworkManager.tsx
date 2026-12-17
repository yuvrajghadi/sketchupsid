import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, Pencil, Plus, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import type {
  Artwork,
  ArtworkCreateInput,
  ArtworkMedium,
  ArtworkStatus,
  PrintSizeOption,
} from '../../types/artwork';
import { getRepositoryProvider, isRepositoryError } from '../../repositories';
import {
  encodeImageFileToWebpDerivatives,
  processUploadedArtworkImage,
} from '../../utils/imageUtils';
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

function getErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    return err.message;
  }
  return fallback;
}

function createOperationUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const hex = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  hex[6] = (hex[6] & 0x0f) | 0x40;
  hex[8] = (hex[8] & 0x3f) | 0x80;
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  const h = hex.map(toHex).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function extractCanonicalArtworkDisplayPath(urlOrPath: string | null | undefined): string | undefined {
  const trimmed = (urlOrPath ?? '').trim();
  if (!trimmed) return undefined;
  if (/^artworks\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/(display|thumb)\.webp$/i.test(trimmed)) {
    return trimmed;
  }
  const publicMatch = trimmed.match(
    /\/storage\/v1\/object\/public\/artwork-public\/([^?#]+)(?:[?#]|$)/i
  );
  if (publicMatch?.[1]) {
    try {
      return decodeURIComponent(publicMatch[1]);
    } catch {
      return publicMatch[1];
    }
  }
  const shortBucketMatch = trimmed.match(/\/artwork-public\/([^?#]+)(?:[?#]|$)/i);
  if (shortBucketMatch?.[1]) {
    try {
      return decodeURIComponent(shortBucketMatch[1]);
    } catch {
      return shortBucketMatch[1];
    }
  }
  if (trimmed.startsWith('/') || /^https:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function getEdgeErrorCode(err: unknown): string | undefined {
  if (isRepositoryError(err) && err.details && typeof err.details.edgeCode === 'string') {
    return err.details.edgeCode;
  }
  return undefined;
}

export function ArtworkManager() {
  const [artworks, setArtworks] = useState<Artwork[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingInitialSlug, setEditingInitialSlug] = useState<string>('');
  const [editingPrimaryImageId, setEditingPrimaryImageId] = useState<string | null>(null);
  const [editingPrimaryImageVersion, setEditingPrimaryImageVersion] = useState<number | null>(null);
  const [editingInitialImageUrl, setEditingInitialImageUrl] = useState<string>('');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ArtworkCreateInput>(EMPTY_FORM);
  const [pendingUploadFile, setPendingUploadFile] = useState<File | null>(null);
  const [uploadError, setUploadError] = useState('');
  const [uploadMeta, setUploadMeta] = useState('');
  const [cleanupNotice, setCleanupNotice] = useState<{
    message: string;
    failedPaths: string[];
    isRetrying: boolean;
  } | null>(null);
  const [signedOriginalPreview, setSignedOriginalPreview] = useState<{
    title: string;
    url: string;
    expiresInSeconds: number;
  } | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const objectPreviewUrlRef = useRef<string | null>(null);
  const pendingUploadStateRef = useRef<{
    file: File;
    artworkId: string | null;
    altText: string;
    key: string;
    derivatives?: { displayWebp: Blob; thumbnailWebp: Blob };
  } | null>(null);

  const isMountedRef = useRef(true);
  const uploadAbortControllerRef = useRef<AbortController | null>(null);

  const clearPendingObjectUrl = useCallback(() => {
    if (objectPreviewUrlRef.current && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectPreviewUrlRef.current);
      objectPreviewUrlRef.current = null;
    }
  }, []);

  const clearPendingUploadState = useCallback(() => {
    clearPendingObjectUrl();
    pendingUploadStateRef.current = null;
    setPendingUploadFile(null);
  }, [clearPendingObjectUrl]);

  const reload = useCallback(async (): Promise<boolean> => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const provider = getRepositoryProvider();
      const [items, health] = await Promise.all([
        provider.artworks.getAll(),
        provider.getHealth(),
      ]);
      if (requestId !== requestIdRef.current) return false;
      setArtworks(items);
      setStorageWarning(health.quotaWarning);
      return true;
    } catch (err) {
      if (requestId !== requestIdRef.current) return false;
      setLoadError(getErrorMessage(err, 'Failed to load artwork catalogue.'));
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
      uploadAbortControllerRef.current?.abort();
      uploadAbortControllerRef.current = null;
      requestIdRef.current += 1;
      clearPendingUploadState();
    };
  }, [clearPendingUploadState, reload]);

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
    clearPendingUploadState();
    setEditingId(null);
    setEditingInitialSlug('');
    setEditingPrimaryImageId(null);
    setEditingPrimaryImageVersion(null);
    setEditingInitialImageUrl('');
    setForm({ ...EMPTY_FORM, printSizes: [] });
    setUploadError('');
    setUploadMeta('');
    setActionError(null);
    setFormOpen(true);
  };

  const openEdit = (artwork: Artwork) => {
    clearPendingUploadState();
    setEditingId(artwork.id);
    setEditingInitialSlug(artwork.slug ?? '');
    setEditingPrimaryImageId(artwork.primaryImageId ?? null);
    setEditingPrimaryImageVersion(
      typeof artwork.primaryImageVersion === 'number' ? artwork.primaryImageVersion : null
    );
    setEditingInitialImageUrl(artwork.imageUrl ?? '');
    setForm({
      ...artwork,
      category: artwork.category ?? '',
      isProvisional: Boolean(artwork.isProvisional),
      isDemo: Boolean(artwork.isDemo),
      printSizes: artwork.printSizes ? artwork.printSizes.map((p) => ({ ...p })) : [],
    });
    setUploadError('');
    setUploadMeta('');
    setActionError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    clearPendingUploadState();
    setFormOpen(false);
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setUploadMeta('');

    const provider = getRepositoryProvider();
    if (provider.kind !== 'local' && provider.storage) {
      const normalizedType =
        file.type?.toLowerCase().trim() === 'image/jpg'
          ? 'image/jpeg'
          : file.type?.toLowerCase().trim();
      if (normalizedType && !['image/jpeg', 'image/png', 'image/webp'].includes(normalizedType)) {
        setUploadError('Unsupported file type. Only JPEG, PNG, and WebP images are permitted.');
        return;
      }
      if (file.size > 15 * 1024 * 1024) {
        setUploadError('Original artwork file exceeds the 15 MiB limit.');
        return;
      }
      clearPendingUploadState();
      pendingUploadStateRef.current = {
        file,
        artworkId: editingId,
        altText: form.title.trim(),
        key: createOperationUuid(),
      };
      setPendingUploadFile(file);
      const kb = Math.max(1, Math.round(file.size / 1024));
      if (typeof URL.createObjectURL === 'function') {
        const objectUrl = URL.createObjectURL(file);
        objectPreviewUrlRef.current = objectUrl;
        setForm((prev) => ({ ...prev, imageUrl: objectUrl }));
      }
      setUploadMeta(
        `Ready for Supabase Storage upload (${file.name}, ~${kb} KB). Original stays private; display/thumb WebP derivatives are generated on save.`
      );
      return;
    }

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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (!form.title.trim()) {
      setActionError('Artwork title is required.');
      return;
    }

    setIsSaving(true);
    setActionError(null);
    setUploadError('');

    try {
      const provider = getRepositoryProvider();
      const isRemoteMediaMode = provider.kind !== 'local' && Boolean(provider.storage);

      // 1. Pre-encode WebP derivatives BEFORE inserting a brand-new DB row so client WebP/validation errors never leave orphan records.
      let preparedDerivatives: { displayWebp: Blob; thumbnailWebp: Blob } | null = null;
      if (pendingUploadFile && isRemoteMediaMode) {
        if (
          pendingUploadStateRef.current?.file === pendingUploadFile &&
          pendingUploadStateRef.current.derivatives
        ) {
          preparedDerivatives = pendingUploadStateRef.current.derivatives;
        } else {
          preparedDerivatives = await encodeImageFileToWebpDerivatives(pendingUploadFile);
          if (pendingUploadStateRef.current?.file === pendingUploadFile) {
            pendingUploadStateRef.current = {
              ...pendingUploadStateRef.current,
              derivatives: preparedDerivatives,
            };
          } else {
            pendingUploadStateRef.current = {
              file: pendingUploadFile,
              artworkId: editingId,
              altText: form.title.trim(),
              key: createOperationUuid(),
              derivatives: preparedDerivatives,
            };
          }
        }
      }

      // In Supabase mode: never persist temporary blob: or inline data: URLs; avoid overwriting unchanged Storage public URLs on edit.
      const trimmedImageUrl = form.imageUrl.trim();
      let submittedImageUrl = trimmedImageUrl;
      if (provider.kind !== 'local') {
        if (pendingUploadFile || trimmedImageUrl.startsWith('blob:') || trimmedImageUrl.startsWith('data:')) {
          submittedImageUrl = '';
        } else if (editingId && trimmedImageUrl === editingInitialImageUrl.trim()) {
          submittedImageUrl = '';
        }
      }

      const resolvedSlugInput = editingId
        ? form.slug.trim() || (editingInitialSlug ? '' : undefined)
        : form.slug.trim();

      const payload: ArtworkCreateInput = {
        ...form,
        imageUrl: submittedImageUrl,
        title: form.title.trim(),
        slug: resolvedSlugInput ?? '',
        category: form.category?.trim() || undefined,
        isProvisional: Boolean(form.isProvisional),
        isDemo: Boolean(form.isDemo),
        printSizes:
          form.status === 'print_edition' && form.printSizes?.length
            ? form.printSizes
            : editingId
              ? []
              : undefined,
      };

      const saved = editingId
        ? await provider.artworks.update(editingId, {
            ...payload,
            slug: resolvedSlugInput,
            // Preserve untouched Storage public URLs cleanly when editing metadata only
            ...(submittedImageUrl === '' && editingId && !pendingUploadFile
              ? { imageUrl: undefined }
              : submittedImageUrl !== '' && editingPrimaryImageId
                ? {
                    expectedImageVersion: editingPrimaryImageVersion ?? undefined,
                    expectedImageDisplayPath:
                      extractCanonicalArtworkDisplayPath(editingInitialImageUrl) ??
                      (editingInitialImageUrl.trim() || undefined),
                  }
                : {}),
          })
        : await provider.artworks.create(payload);

      const wasCreating = !editingId;
      const existingPrimaryImageId = editingPrimaryImageId || saved.primaryImageId || null;

      if (wasCreating) {
        // Transition newly created artwork into recoverable edit mode immediately so upload retries keep saved.id and original slug cleanly.
        setEditingId(saved.id);
        setEditingInitialSlug(saved.slug || payload.slug);
        if (saved.primaryImageId) {
          setEditingPrimaryImageId(saved.primaryImageId);
        }
        if (typeof saved.primaryImageVersion === 'number') {
          setEditingPrimaryImageVersion(saved.primaryImageVersion);
        }
        if (saved.imageUrl) {
          setEditingInitialImageUrl(saved.imageUrl);
        }
        setForm((prev) => ({
          ...prev,
          slug: saved.slug || prev.slug,
        }));
      } else if (
        submittedImageUrl !== '' &&
        !pendingUploadFile &&
        typeof saved.primaryImageVersion === 'number'
      ) {
        setEditingPrimaryImageVersion(saved.primaryImageVersion);
        setEditingInitialImageUrl(saved.imageUrl);
      }

      if (pendingUploadFile && preparedDerivatives && provider.storage) {
        const controller = new AbortController();
        uploadAbortControllerRef.current = controller;
        const normalizedTitle = saved.title.trim();

        if (!existingPrimaryImageId) {
          const currentOp = pendingUploadStateRef.current;
          if (!currentOp || currentOp.file !== pendingUploadFile) {
            pendingUploadStateRef.current = {
              file: pendingUploadFile,
              artworkId: saved.id,
              altText: normalizedTitle,
              key: createOperationUuid(),
              derivatives: preparedDerivatives,
            };
          } else if (currentOp.artworkId === null) {
            // First upload for newly created artwork: bind operation to saved.id and resolved altText cleanly
            pendingUploadStateRef.current = {
              ...currentOp,
              artworkId: saved.id,
              altText: normalizedTitle,
              derivatives: currentOp.derivatives ?? preparedDerivatives,
            };
          } else if (
            currentOp.artworkId !== saved.id ||
            currentOp.altText !== normalizedTitle
          ) {
            // Hashed payload field changed between attempts: rotate idempotencyKey while preserving cached WebP derivatives
            pendingUploadStateRef.current = {
              file: pendingUploadFile,
              artworkId: saved.id,
              altText: normalizedTitle,
              key: createOperationUuid(),
              derivatives: currentOp.derivatives ?? preparedDerivatives,
            };
          }
        }

        try {
          let mediaResult;
          if (existingPrimaryImageId) {
            const resolvedExpectedVersion =
              editingPrimaryImageVersion ?? saved.primaryImageVersion;
            const resolvedExpectedDisplayPath =
              extractCanonicalArtworkDisplayPath(editingInitialImageUrl) ??
              extractCanonicalArtworkDisplayPath(saved.imageUrl);

            if (
              typeof resolvedExpectedVersion !== 'number' ||
              !Number.isInteger(resolvedExpectedVersion) ||
              resolvedExpectedVersion < 1 ||
              !resolvedExpectedDisplayPath
            ) {
              throw new Error(
                'Cannot replace image without current version and display path. Refresh the catalogue and try again.'
              );
            }

            mediaResult = await provider.storage.replaceArtworkMedia({
              imageId: existingPrimaryImageId,
              originalFile: pendingUploadFile,
              displayWebp: preparedDerivatives.displayWebp,
              thumbnailWebp: preparedDerivatives.thumbnailWebp,
              altText: saved.title,
              expectedVersion: resolvedExpectedVersion,
              expectedDisplayPath: resolvedExpectedDisplayPath,
              signal: controller.signal,
            });
          } else {
            mediaResult = await provider.storage.uploadArtworkMedia({
              artworkId: saved.id,
              originalFile: pendingUploadFile,
              displayWebp: preparedDerivatives.displayWebp,
              thumbnailWebp: preparedDerivatives.thumbnailWebp,
              altText: saved.title,
              sortOrder: 0,
              idempotencyKey: pendingUploadStateRef.current?.key,
              signal: controller.signal,
            });
          }
          if (!isMountedRef.current) return;
          setEditingPrimaryImageId(mediaResult.imageId);
          if (typeof mediaResult.version === 'number') {
            setEditingPrimaryImageVersion(mediaResult.version);
          } else if (existingPrimaryImageId) {
            setEditingPrimaryImageVersion((prev) => (prev ?? 1) + 1);
          } else {
            setEditingPrimaryImageVersion(1);
          }
          setEditingInitialImageUrl(mediaResult.displayUrl);
          setForm((prev) => ({
            ...prev,
            imageUrl: mediaResult.displayUrl,
            slug: saved.slug || prev.slug,
          }));
          clearPendingUploadState();

          const hasCleanupIssues =
            (mediaResult.cleanupWarnings && mediaResult.cleanupWarnings.length > 0) ||
            (mediaResult.failedCleanupPaths && mediaResult.failedCleanupPaths.length > 0);
          if (hasCleanupIssues) {
            const warningsText = mediaResult.cleanupWarnings?.join(' ') || '';
            setCleanupNotice({
              message: `Artwork image replaced successfully, but cleanup of superseded storage files was incomplete. ${warningsText}`.trim(),
              failedPaths: mediaResult.failedCleanupPaths ?? [],
              isRetrying: false,
            });
          } else if (existingPrimaryImageId) {
            setCleanupNotice(null);
          }
        } catch (uploadErr) {
          if (!isMountedRef.current) return;
          const edgeCode = getEdgeErrorCode(uploadErr);
          const isStaleConflict =
            Boolean(existingPrimaryImageId) &&
            ((isRepositoryError(uploadErr) && uploadErr.code === 'CONFLICT') ||
              edgeCode === 'CONCURRENT_MODIFICATION');

          await reload();

          if (isStaleConflict) {
            try {
              const latest = await provider.artworks.getById(saved.id);
              if (latest && isMountedRef.current) {
                setEditingPrimaryImageId(latest.primaryImageId ?? existingPrimaryImageId);
                setEditingPrimaryImageVersion(
                  typeof latest.primaryImageVersion === 'number'
                    ? latest.primaryImageVersion
                    : null
                );
                setEditingInitialImageUrl(latest.imageUrl ?? '');
                setForm((prev) => ({
                  ...prev,
                  imageUrl: latest.imageUrl ?? '',
                }));
              }
            } catch {
              // Reload already refreshed catalogue table
            }
            clearPendingUploadState();
            throw new Error(
              'Image replacement conflict: another session modified this artwork image while you were editing. The latest catalogue image has been loaded—review it and choose your file again if you still want to replace it.'
            );
          }

          if (
            edgeCode === 'IDEMPOTENCY_KEY_EXPIRED' ||
            edgeCode === 'UPLOAD_STATE_INCOMPLETE' ||
            edgeCode === 'IDEMPOTENCY_CONFLICT'
          ) {
            pendingUploadStateRef.current = {
              file: pendingUploadFile,
              artworkId: saved.id,
              altText: normalizedTitle,
              key: createOperationUuid(),
              derivatives: preparedDerivatives,
            };
          }

          const uploadReason = getErrorMessage(uploadErr, 'Image upload failed.');
          const slugSummary = saved.slug ? ` (slug: "${saved.slug}")` : '';
          throw new Error(
            wasCreating
              ? `Artwork metadata saved${slugSummary}, but image upload failed (${uploadReason}). Retry saving to complete the upload without creating a duplicate record.`
              : `Artwork changes were saved, but image replacement failed (${uploadReason}). Existing artwork data remains preserved.`
          );
        } finally {
          if (uploadAbortControllerRef.current === controller) {
            uploadAbortControllerRef.current = null;
          }
        }
      }

      clearPendingUploadState();
      const refreshed = await reload();
      setFormOpen(false);
      if (!refreshed) {
        setActionError(
          'Artwork was saved, but refreshing the catalogue list failed. Use Retry above to reload.'
        );
      }
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to save artwork changes.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleMarkVerified = async (art: Artwork) => {
    if (isSaving) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const provider = getRepositoryProvider();
      await provider.artworks.update(art.id, { isProvisional: false });
      await reload();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to verify artwork metadata.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id: string, title: string) => {
    if (isSaving) return;
    if (!window.confirm(`Remove "${title}" from the studio catalogue?`)) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const provider = getRepositoryProvider();
      await provider.artworks.delete(id);
      await reload();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to remove artwork from catalogue.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleViewSignedOriginal = async (art: Artwork) => {
    const provider = getRepositoryProvider();
    if (!provider.storage || !art.primaryImageId || isSaving) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const result = await provider.storage.getOriginalSignedUrl(art.primaryImageId, 180);
      setSignedOriginalPreview({
        title: art.title,
        url: result.signedUrl,
        expiresInSeconds: result.expiresInSeconds,
      });
    } catch (err) {
      setActionError(getErrorMessage(err, 'Unable to generate signed original URL.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeletePrimaryMedia = async () => {
    const provider = getRepositoryProvider();
    if (!provider.storage || !editingPrimaryImageId || isSaving) return;
    if (!window.confirm('Delete the uploaded Storage media assets for this artwork?')) return;
    setIsSaving(true);
    setActionError(null);
    try {
      await provider.storage.deleteArtworkMedia(editingPrimaryImageId);
      setEditingPrimaryImageId(null);
      setEditingPrimaryImageVersion(null);
      setForm((prev) => ({ ...prev, imageUrl: '' }));
      await reload();
    } catch (err) {
      setActionError(getErrorMessage(err, 'Failed to delete stored artwork media.'));
    } finally {
      setIsSaving(false);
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

      {cleanupNotice && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 border border-[#C88424]/40 bg-[#FFF8EB] px-4 py-3 text-xs text-[#6B4610]"
          role="status"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C88424]" />
            <span>{cleanupNotice.message}</span>
          </div>
          <div className="flex items-center gap-3">
            {cleanupNotice.failedPaths.length > 0 && (
              <button
                type="button"
                disabled={cleanupNotice.isRetrying}
                onClick={async () => {
                  const provider = getRepositoryProvider();
                  if (!provider.storage?.retryArtworkMediaCleanup) return;
                  setCleanupNotice((prev) => (prev ? { ...prev, isRetrying: true } : prev));
                  try {
                    const retryRes = await provider.storage.retryArtworkMediaCleanup(
                      cleanupNotice.failedPaths
                    );
                    if (!isMountedRef.current) return;
                    if (
                      retryRes.remainingFailedPaths.length === 0 &&
                      retryRes.remainingWarnings.length === 0
                    ) {
                      setCleanupNotice(null);
                    } else {
                      setCleanupNotice({
                        message: `Cleanup retry partially succeeded (${retryRes.cleanedPaths.length} cleaned). ${retryRes.remainingWarnings.join(' ')}`.trim(),
                        failedPaths: retryRes.remainingFailedPaths,
                        isRetrying: false,
                      });
                    }
                  } catch (retryErr) {
                    if (!isMountedRef.current) return;
                    setCleanupNotice((prev) =>
                      prev
                        ? {
                            ...prev,
                            message: `Cleanup retry failed (${getErrorMessage(retryErr, 'Please retry later.')}). Active artwork media remains safe.`,
                            isRetrying: false,
                          }
                        : prev
                    );
                  }
                }}
                className="border border-[#C88424] bg-white px-2.5 py-1 font-mono text-[11px] uppercase text-[#6B4610] hover:bg-[#FAF6EC] disabled:opacity-50"
              >
                {cleanupNotice.isRetrying ? 'Retrying...' : 'Retry Cleanup'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setCleanupNotice(null)}
              className="font-mono text-[11px] text-[#77716A] uppercase hover:text-[#18181B]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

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

      {signedOriginalPreview && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-[#244FDC]/30 bg-white px-4 py-3 text-xs">
          <div className="min-w-0">
            <span className="font-mono font-medium uppercase">
              Private Original ({signedOriginalPreview.expiresInSeconds}s TTL):
            </span>{' '}
            <span className="text-[#171717]/80">{signedOriginalPreview.title}</span>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={signedOriginalPreview.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#244FDC] uppercase underline"
            >
              Open Original <ExternalLink className="h-3 w-3" />
            </a>
            <button
              type="button"
              onClick={() => setSignedOriginalPreview(null)}
              className="font-mono text-[11px] text-[#77716A] uppercase hover:text-[#18181B]"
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

      {loading && artworks.length === 0 && (
        <div className="border border-[#E7E3DC] bg-white px-4 py-8 text-center font-mono text-xs text-[#77716A] uppercase">
          Loading Artwork Catalogue…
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
              onClick={closeForm}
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

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            <div>
              {editingPrimaryImageId && getRepositoryProvider().storage && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleDeletePrimaryMedia()}
                  className="border border-red-200 px-3 py-2 text-xs text-red-700 uppercase hover:bg-red-50 disabled:opacity-50"
                >
                  Remove Storage Media
                </button>
              )}
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                disabled={isSaving}
                onClick={closeForm}
                className="border border-[#E7E3DC] px-4 py-2 text-xs uppercase disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="bg-[#18181B] px-5 py-2 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57] disabled:opacity-50"
              >
                {isSaving
                  ? 'Saving…'
                  : editingId
                    ? pendingUploadFile && !editingPrimaryImageId
                      ? 'Retry Upload & Save'
                      : 'Save Changes'
                    : 'Create Artwork'}
              </button>
            </div>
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
              {art.primaryImageId && getRepositoryProvider().storage && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleViewSignedOriginal(art)}
                  className="inline-flex items-center gap-1 border border-[#244FDC]/30 px-2.5 py-1.5 text-xs text-[#244FDC] hover:border-[#244FDC] disabled:opacity-50"
                >
                  Original
                </button>
              )}
              {art.isProvisional && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleMarkVerified(art)}
                  className="inline-flex items-center gap-1 border border-[#2F6B48]/40 bg-[#EFF7F2] px-2.5 py-1.5 text-xs text-[#2F6B48] hover:border-[#2F6B48] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  Mark Verified
                </button>
              )}
              <button
                type="button"
                disabled={isSaving}
                onClick={() => openEdit(art)}
                className="inline-flex items-center gap-1 border border-[#E7E3DC] px-3 py-1.5 text-xs text-[#18181B] hover:border-[#18181B] disabled:opacity-50"
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleDelete(art.id, art.title)}
                className="inline-flex items-center gap-1 border border-red-200 px-3 py-1.5 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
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
