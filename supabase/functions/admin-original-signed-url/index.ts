// ============================================================================
// Sid's Artverse — Edge Function: admin-original-signed-url
// Issues short-lived (180s) signed download URLs for private artwork-originals
// strictly after verifying caller JWT + admin_users + is_artist_admin().
// ============================================================================

import {
  createOriginalSignedUrlWorkflow,
  type ArtworkStorageServiceClient,
} from '../_shared/artworkStorageWorkflow.ts';
import { verifyArtistAdminRequest, type CallerAuthClient } from '../_shared/adminAuth.ts';
import { StorageSecurityError } from '../_shared/storagePolicy.ts';
import {
  MAX_ADMIN_JSON_REQUEST_BYTES,
  buildCorsHeaders,
  createEdgeSupabaseClients,
  errorToResponse,
  hasValidCorsConfig,
  isAllowedCorsOrigin,
  isDevelopmentEdgeEnvironment,
  jsonResponse,
  readBoundedJsonObject,
} from '../_shared/edgeRuntime.ts';

declare const Deno:
  | {
      serve?: (handler: (req: Request) => Promise<Response> | Response) => void;
    }
  | undefined;

export interface AdminOriginalSignedUrlRuntimeDeps {
  createClients?: (authorizationHeader: string | null) => {
    userClient: CallerAuthClient;
    serviceClient: ArtworkStorageServiceClient;
    requireAal2: boolean;
  };
  allowedOrigin?: string;
  isDevelopment?: boolean;
  maxBodyBytes?: number;
}

export async function handleAdminOriginalSignedUrlRequest(
  req: Request,
  runtimeDeps?: AdminOriginalSignedUrlRuntimeDeps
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

    const contentType = (req.headers.get('Content-Type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      throw new StorageSecurityError(
        'UNSUPPORTED_CONTENT_TYPE',
        'Expected application/json request body.',
        415
      );
    }

    const body = await readBoundedJsonObject(
      req,
      runtimeDeps?.maxBodyBytes ?? MAX_ADMIN_JSON_REQUEST_BYTES
    );
    let expiresInSeconds: number | undefined;
    if (body.expiresInSeconds !== undefined) {
      if (
        typeof body.expiresInSeconds !== 'number' ||
        !Number.isFinite(body.expiresInSeconds) ||
        body.expiresInSeconds <= 0
      ) {
        throw new StorageSecurityError(
          'INVALID_TTL',
          'expiresInSeconds must be a positive finite number.',
          400
        );
      }
      expiresInSeconds = body.expiresInSeconds;
    }

    const result = await createOriginalSignedUrlWorkflow(
      {
        authorizationHeader: authHeader,
        userClient,
        serviceClient,
        requireAal2,
      },
      {
        imageId: typeof body.imageId === 'string' ? body.imageId : '',
        expiresInSeconds,
      }
    );

    return jsonResponse(result, 200, corsHeaders);
  } catch (err) {
    return errorToResponse(err, corsHeaders);
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((req: Request) => handleAdminOriginalSignedUrlRequest(req));
}
