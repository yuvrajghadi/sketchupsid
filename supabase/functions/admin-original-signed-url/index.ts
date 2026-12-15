// ============================================================================
// Sid's Artverse — Edge Function: admin-original-signed-url
// Issues short-lived (180s) signed download URLs for private artwork-originals
// strictly after verifying caller JWT + admin_users + is_artist_admin().
// ============================================================================

import {
  createOriginalSignedUrlWorkflow,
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

export interface AdminOriginalSignedUrlRuntimeDeps {
  createClients?: (authorizationHeader: string | null) => {
    userClient: CallerAuthClient;
    serviceClient: ArtworkStorageServiceClient;
    requireAal2: boolean;
  };
  allowedOrigin?: string;
}

export async function handleAdminOriginalSignedUrlRequest(
  req: Request,
  runtimeDeps?: AdminOriginalSignedUrlRuntimeDeps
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

    let parsedBody: unknown;
    try {
      parsedBody = await req.json();
    } catch {
      throw new StorageSecurityError('INVALID_JSON', 'Request body must be valid JSON.', 400);
    }
    if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
      throw new StorageSecurityError('INVALID_JSON', 'JSON request body must be an object.', 400);
    }

    const body = parsedBody as Record<string, unknown>;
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
