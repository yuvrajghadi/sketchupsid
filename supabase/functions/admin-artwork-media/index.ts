// ============================================================================
// Sid's Artverse — Edge Function: admin-artwork-media
// Handles authenticated artist-admin uploads, replacements, deletions, and
// editorial WebP uploads using server-side validation + compensating rollbacks.
// ============================================================================

import { createImageProcessor, type ImageProcessorAdapter } from '../_shared/imageProcessor.ts';
import {
  deleteArtworkMediaWorkflow,
  deleteEditorialMediaWorkflow,
  replaceArtworkMediaWorkflow,
  retryArtworkCleanupWorkflow,
  uploadArtworkMediaWorkflow,
  uploadEditorialMediaWorkflow,
  type ArtworkStorageServiceClient,
} from '../_shared/artworkStorageWorkflow.ts';
import { verifyArtistAdminRequest, type CallerAuthClient } from '../_shared/adminAuth.ts';
import { StorageSecurityError } from '../_shared/storagePolicy.ts';
import {
  MAX_ADMIN_JSON_REQUEST_BYTES,
  MAX_ADMIN_MULTIPART_REQUEST_BYTES,
  buildCorsHeaders,
  createEdgeSupabaseClients,
  errorToResponse,
  hasValidCorsConfig,
  isAllowedCorsOrigin,
  isDevelopmentEdgeEnvironment,
  jsonResponse,
  readBoundedJsonObject,
  readBoundedMultipartFormData,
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
  isDevelopment?: boolean;
  maxJsonBodyBytes?: number;
  maxMultipartBodyBytes?: number;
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

function parseRequiredPositiveIntField(form: FormData, field: string): number {
  const entry = readOptionalTextField(form, field);
  if (entry === undefined || entry.trim() === '') {
    throw new StorageSecurityError(
      'MISSING_EXPECTED_VERSION',
      `${field} is required for artwork image replacement.`,
      400
    );
  }
  const parsed = Number(entry.trim());
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new StorageSecurityError(
      'INVALID_EXPECTED_VERSION',
      `${field} must be a positive integer.`,
      400
    );
  }
  return parsed;
}

function parseRequiredDisplayPathField(form: FormData, field: string): string {
  const entry = readOptionalTextField(form, field);
  if (entry === undefined || entry.trim() === '') {
    throw new StorageSecurityError(
      'MISSING_EXPECTED_DISPLAY_PATH',
      `${field} is required for artwork image replacement.`,
      400
    );
  }
  return entry.trim();
}

export async function handleAdminArtworkMediaRequest(
  req: Request,
  runtimeDeps?: AdminArtworkMediaRuntimeDeps
): Promise<Response> {
  const requestOrigin = req.headers.get('Origin');
  const isDev = isDevelopmentEdgeEnvironment({ isDevelopment: runtimeDeps?.isDevelopment });
  const corsHeaders = buildCorsHeaders(requestOrigin, runtimeDeps?.allowedOrigin, {
    isDevelopment: isDev,
  });

  if (!hasValidCorsConfig(runtimeDeps?.allowedOrigin, { isDevelopment: isDev })) {
    return jsonResponse(
      { error: 'Server configuration error.', code: 'SERVER_CONFIG_MISSING' },
      500,
      corsHeaders
    );
  }

  if (!isAllowedCorsOrigin(requestOrigin, runtimeDeps?.allowedOrigin, { isDevelopment: isDev })) {
    return jsonResponse(
      { error: 'Origin not allowed.', code: 'ORIGIN_NOT_ALLOWED' },
      403,
      corsHeaders
    );
  }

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

    // Reject unauthenticated, non-admin, or non-AAL2 callers BEFORE reading/parsing request bodies.
    await verifyArtistAdminRequest({
      authorizationHeader: authHeader,
      userClient,
      serviceClient,
      requireAal2,
    });

    const imageProcessor = runtimeDeps?.imageProcessor ?? createImageProcessor();
    const rawContentType = req.headers.get('Content-Type') ?? '';
    const contentType = rawContentType.toLowerCase();

    if (contentType.includes('application/json')) {
      const body = await readBoundedJsonObject(
        req,
        runtimeDeps?.maxJsonBodyBytes ?? MAX_ADMIN_JSON_REQUEST_BYTES
      );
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
        return jsonResponse({ ...result }, 200, corsHeaders);
      }
      if (body.action === 'delete-editorial') {
        const result = await deleteEditorialMediaWorkflow(
          {
            authorizationHeader: authHeader,
            userClient,
            serviceClient,
            requireAal2,
          },
          { publicPath: typeof body.publicPath === 'string' ? body.publicPath : '' }
        );
        return jsonResponse({ ...result }, 200, corsHeaders);
      }
      if (body.action === 'retry-artwork-cleanup') {
        const rawPaths = Array.isArray(body.paths) ? body.paths : [];
        const result = await retryArtworkCleanupWorkflow(
          {
            authorizationHeader: authHeader,
            userClient,
            serviceClient,
            requireAal2,
          },
          { paths: rawPaths as string[] }
        );
        return jsonResponse({ ...result }, 200, corsHeaders);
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

    const form = await readBoundedMultipartFormData(
      req,
      rawContentType,
      runtimeDeps?.maxMultipartBodyBytes ?? MAX_ADMIN_MULTIPART_REQUEST_BYTES
    );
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
          expectedVersion: parseRequiredPositiveIntField(form, 'expectedVersion'),
          expectedDisplayPath: parseRequiredDisplayPathField(form, 'expectedDisplayPath'),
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
          idempotencyKey:
            readOptionalTextField(form, 'idempotencyKey') ??
            req.headers.get('Idempotency-Key') ??
            undefined,
          preEncodedDerivatives,
        }
      );
      return jsonResponse(res, res.deduplicated ? 200 : 201, corsHeaders);
    }

    throw new StorageSecurityError('UNSUPPORTED_ACTION', `Unsupported action: ${action}`, 400);
  } catch (err) {
    return errorToResponse(err, corsHeaders);
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((req: Request) => handleAdminArtworkMediaRequest(req));
}
