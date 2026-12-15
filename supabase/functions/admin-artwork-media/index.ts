// ============================================================================
// Sid's Artverse — Edge Function: admin-artwork-media
// Handles authenticated artist-admin uploads, replacements, deletions, and
// editorial WebP uploads using server-side validation + compensating rollbacks.
// ============================================================================

import { createImageProcessor, type ImageProcessorAdapter } from '../_shared/imageProcessor.ts';
import {
  deleteArtworkMediaWorkflow,
  replaceArtworkMediaWorkflow,
  uploadArtworkMediaWorkflow,
  uploadEditorialMediaWorkflow,
  type ArtworkStorageServiceClient,
} from '../_shared/artworkStorageWorkflow.ts';
import type { CallerAuthClient } from '../_shared/adminAuth.ts';
import { StorageSecurityError } from '../_shared/storagePolicy.ts';
import {
  buildCorsHeaders,
  createEdgeSupabaseClients,
  errorToResponse,
  jsonResponse,
} from '../_shared/edgeRuntime.ts';

declare const Deno:
  | {
      serve?: (handler: (req: Request) => Promise<Response> | Response) => void;
    }
  | undefined;

export interface AdminArtworkMediaRuntimeDeps {
  createClients?: (authorizationHeader: string | null) => {
    userClient: CallerAuthClient;
    serviceClient: ArtworkStorageServiceClient;
    requireAal2: boolean;
  };
  imageProcessor?: ImageProcessorAdapter;
  allowedOrigin?: string;
}

async function readFileFieldBytes(
  form: FormData,
  field: string
): Promise<{ bytes: Uint8Array; type: string; name: string } | null> {
  const entry = form.get(field);
  if (!entry || typeof entry === 'string') return null;
  const buf = await entry.arrayBuffer();
  return {
    bytes: new Uint8Array(buf),
    type: entry.type,
    name: entry.name,
  };
}

function readOptionalTextField(form: FormData, field: string): string | undefined {
  const entry = form.get(field);
  if (entry === null) return undefined;
  if (typeof entry !== 'string') {
    throw new StorageSecurityError('INVALID_FIELD', `Field ${field} must be text.`, 400);
  }
  return entry;
}

function parseSortOrderField(form: FormData): number {
  const entry = readOptionalTextField(form, 'sortOrder');
  if (entry === undefined || entry.trim() === '') return 0;
  const parsed = Number(entry.trim());
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new StorageSecurityError(
      'INVALID_SORT_ORDER',
      'sortOrder must be a non-negative integer.',
      400
    );
  }
  return parsed;
}

async function parseJsonObjectBody(req: Request): Promise<Record<string, unknown>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new StorageSecurityError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StorageSecurityError('INVALID_JSON', 'JSON request body must be an object.', 400);
  }
  return raw as Record<string, unknown>;
}

export async function handleAdminArtworkMediaRequest(
  req: Request,
  runtimeDeps?: AdminArtworkMediaRuntimeDeps
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(req.headers.get('Origin'), runtimeDeps?.allowedOrigin);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.', code: 'METHOD_NOT_ALLOWED' }, 405, corsHeaders);
  }

  try {
    const authHeader = req.headers.get('Authorization');
    const createClients =
      runtimeDeps?.createClients ??
      ((header: string | null) => {
        const created = createEdgeSupabaseClients(header);
        return {
          userClient: created.userClient as unknown as CallerAuthClient,
          serviceClient: created.serviceClient as unknown as ArtworkStorageServiceClient,
          requireAal2: created.requireAal2,
        };
      });
    const { userClient, serviceClient, requireAal2 } = createClients(authHeader);
    const imageProcessor = runtimeDeps?.imageProcessor ?? createImageProcessor();

    const contentType = (req.headers.get('Content-Type') ?? '').toLowerCase();

    if (contentType.includes('application/json')) {
      const body = await parseJsonObjectBody(req);
      if (body.action === 'delete') {
        const result = await deleteArtworkMediaWorkflow(
          {
            authorizationHeader: authHeader,
            userClient,
            serviceClient,
            requireAal2,
          },
          { imageId: typeof body.imageId === 'string' ? body.imageId : '' }
        );
        return jsonResponse(result, 200, corsHeaders);
      }
      throw new StorageSecurityError('UNSUPPORTED_ACTION', 'Unsupported JSON action.', 400);
    }

    if (!contentType.includes('multipart/form-data')) {
      throw new StorageSecurityError(
        'UNSUPPORTED_CONTENT_TYPE',
        'Expected multipart/form-data or application/json.',
        415
      );
    }

    const form = await req.formData();
    const action = (readOptionalTextField(form, 'action') ?? 'upload').trim();

    if (action === 'upload-editorial') {
      const scopeRaw = (readOptionalTextField(form, 'scope') ?? '').trim();
      if (scopeRaw !== 'journal' && scopeRaw !== 'studio') {
        throw new StorageSecurityError('INVALID_SCOPE', 'Scope must be journal or studio.', 400);
      }
      const file = await readFileFieldBytes(form, 'file');
      if (!file) {
        throw new StorageSecurityError('MISSING_FILE', 'Editorial image file is required.', 400);
      }
      const res = await uploadEditorialMediaWorkflow(
        {
          authorizationHeader: authHeader,
          userClient,
          serviceClient,
          requireAal2,
        },
        {
          scope: scopeRaw,
          entryId: readOptionalTextField(form, 'entryId'),
          imageBytes: file.bytes,
          declaredMime: file.type,
          originalFilename: file.name,
        }
      );
      return jsonResponse(res, 200, corsHeaders);
    }

    const original = await readFileFieldBytes(form, 'original');
    if (!original) {
      throw new StorageSecurityError('MISSING_ORIGINAL', 'Original artwork file is required.', 400);
    }
    const display = await readFileFieldBytes(form, 'display');
    const thumbnail = await readFileFieldBytes(form, 'thumbnail');

    if ((display && !thumbnail) || (!display && thumbnail)) {
      throw new StorageSecurityError(
        'INCOMPLETE_DERIVATIVES',
        'Both display and thumbnail WebP derivatives must be provided together.',
        400
      );
    }

    const preEncodedDerivatives =
      display && thumbnail
        ? {
            displayBytes: display.bytes,
            displayDeclaredMime: display.type,
            thumbnailBytes: thumbnail.bytes,
            thumbnailDeclaredMime: thumbnail.type,
          }
        : undefined;

    if (action === 'replace') {
      const res = await replaceArtworkMediaWorkflow(
        {
          authorizationHeader: authHeader,
          userClient,
          serviceClient,
          imageProcessor,
          requireAal2,
        },
        {
          imageId: readOptionalTextField(form, 'imageId') ?? '',
          originalBytes: original.bytes,
          declaredMime: original.type,
          originalFilename: original.name,
          altText: readOptionalTextField(form, 'altText'),
          preEncodedDerivatives,
        }
      );
      return jsonResponse(res, 200, corsHeaders);
    }

    if (action === 'upload') {
      const res = await uploadArtworkMediaWorkflow(
        {
          authorizationHeader: authHeader,
          userClient,
          serviceClient,
          imageProcessor,
          requireAal2,
        },
        {
          artworkId: readOptionalTextField(form, 'artworkId') ?? '',
          originalBytes: original.bytes,
          declaredMime: original.type,
          originalFilename: original.name,
          altText: readOptionalTextField(form, 'altText'),
          sortOrder: parseSortOrderField(form),
          preEncodedDerivatives,
        }
      );
      return jsonResponse(res, 201, corsHeaders);
    }

    throw new StorageSecurityError('UNSUPPORTED_ACTION', `Unsupported action: ${action}`, 400);
  } catch (err) {
    return errorToResponse(err, corsHeaders);
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((req: Request) => handleAdminArtworkMediaRequest(req));
}
