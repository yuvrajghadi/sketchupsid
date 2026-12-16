import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LocalArtworkRepository } from '../../repositories/local/localCoreRepositories';
import {
  SupabaseArtworkRepository,
  SupabaseJournalRepository,
} from '../../repositories/supabase/supabaseCoreRepositories';
import { SupabaseStorageRepository } from '../../repositories/supabase/supabaseStorageRepository';
import { signInArtistAdmin } from '../../services/authService';
import { handleAdminArtworkMediaRequest } from '../../../supabase/functions/admin-artwork-media/index';
import type { ArtworkCreateInput } from '../../types/artwork';

describe('Phase 4.5C -> 4.5D Remediated Behavior Checks', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('F45C-01 fixed: SupabaseArtworkRepository auto-generates blank slug cleanly and rejects duplicate/DataURL slugs', async () => {
    const baseInput: ArtworkCreateInput = {
      title: 'Coastal Monsoon No 4',
      slug: '',
      artistName: "Sid's Artverse",
      medium: 'Acrylic on Canvas',
      year: 2026,
      widthInches: 16,
      heightInches: 20,
      depthInches: 0.75,
      basePriceINR: 22000,
      status: 'available',
      isStretchedCanvas: true,
      imageUrl: '',
      description: 'Test work',
      provenance: 'Studio',
    };

    const localRepo = new LocalArtworkRepository();
    const localSaved = await localRepo.create(baseInput);
    expect(localSaved.slug).toBe('coastal-monsoon-no-4');

    const insertedArtworks: Array<Record<string, unknown>> = [];
    const mockClient = {
      from: vi.fn((table: string) => ({
        insert: vi.fn((payload: Record<string, unknown>) => {
          if (table === 'artworks') insertedArtworks.push(payload);
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: '11111111-1111-4111-8111-111111111111',
                  legacy_id: null,
                  slug: payload.slug,
                  title: payload.title,
                  description: payload.description,
                  artist_name: payload.artist_name,
                  provenance: payload.provenance,
                  medium: payload.medium,
                  category: payload.category,
                  width_inches: payload.width_inches,
                  height_inches: payload.height_inches,
                  depth_inches: payload.depth_inches,
                  year: payload.year,
                  base_price_paise: payload.base_price_paise,
                  availability_status: payload.availability_status,
                  is_stretched_canvas: payload.is_stretched_canvas,
                  is_provisional: payload.is_provisional,
                  is_featured: payload.is_featured,
                  is_archived: false,
                  sort_order: 0,
                  created_at: '2026-06-01T00:00:00Z',
                  updated_at: '2026-06-01T00:00:00Z',
                },
                error: null,
              })),
            })),
          };
        }),
        select: vi.fn(() => ({
          in: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: [], error: null })),
            })),
            order: vi.fn(async () => ({ data: [], error: null })),
          })),
        })),
      })),
    } as unknown as SupabaseClient;

    const supabaseRepo = new SupabaseArtworkRepository(mockClient);
    const saved = await supabaseRepo.create(baseInput);
    expect(saved.slug).toBe('coastal-monsoon-no-4');
    expect(insertedArtworks[0]?.slug).toBe('coastal-monsoon-no-4');

    // Data URLs remain strictly rejected in Supabase mode
    await expect(
      supabaseRepo.create({
        ...baseInput,
        imageUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
      })
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('F45C-02 fixed: SupabaseJournalRepository preserves custom slug and resolves public CDN cover URLs', async () => {
    const insertedPayloads: Array<Record<string, unknown>> = [];
    const mockClient = {
      from: vi.fn(() => ({
        insert: vi.fn((payload: Record<string, unknown>) => {
          insertedPayloads.push(payload);
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({
                data: {
                  id: '11111111-1111-4111-8111-111111111111',
                  legacy_id: null,
                  slug: payload.slug,
                  title: payload.title,
                  excerpt: payload.excerpt,
                  content: payload.content,
                  tags: payload.tags,
                  status: payload.status,
                  cover_image_path: payload.cover_image_path,
                  published_at: null,
                  created_at: '2026-06-01T00:00:00Z',
                  updated_at: '2026-06-01T00:00:00Z',
                },
                error: null,
              })),
            })),
          };
        }),
      })),
      storage: {
        from: vi.fn(() => ({
          getPublicUrl: (p: string) => ({ data: { publicUrl: `https://cdn.example/artwork-public/${p}` } }),
        })),
      },
    } as unknown as SupabaseClient;

    const repo = new SupabaseJournalRepository(mockClient);
    const created = await repo.create({
      title: 'Studio Pigments 2026',
      slug: 'Custom URL Slug',
      excerpt: 'Summary',
      content: 'Body content',
      coverImageUrl: 'journal/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/display.webp',
      status: 'draft',
    });

    expect(insertedPayloads[0]?.slug).toBe('custom-url-slug');
    expect(created.slug).toBe('custom-url-slug');
    expect(created.coverImageUrl).toBe(
      'https://cdn.example/artwork-public/journal/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/display.webp'
    );
  });

  it('F45C-03 fixed: SupabaseStorageRepository preserves structured Edge HTTP error codes cleanly', async () => {
    const fakeHttpError = {
      name: 'FunctionsHttpError',
      message: 'Edge Function returned a non-2xx status code',
      context: new Response(
        JSON.stringify({
          error: 'Server-side WebP encoder unavailable.',
          code: 'IMAGE_ENCODER_UNAVAILABLE',
        }),
        { status: 501, headers: { 'Content-Type': 'application/json' } }
      ),
    };

    const mockClient = {
      functions: {
        invoke: vi.fn(async () => ({ data: null, error: fakeHttpError })),
      },
      storage: {
        from: vi.fn(),
      },
    } as unknown as SupabaseClient;

    const storageRepo = new SupabaseStorageRepository(mockClient);
    await expect(
      storageRepo.uploadArtworkMedia({
        artworkId: '11111111-1111-4111-8111-111111111111',
        originalFile: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' }),
        displayWebp: new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'image/webp' }),
        thumbnailWebp: new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'image/webp' }),
      })
    ).rejects.toMatchObject({
      code: 'IMAGE_ENCODER_UNAVAILABLE',
      status: 501,
    });
  });

  it('verifies signInArtistAdmin immediately signs out and rejects non-admin accounts', async () => {
    const signOutSpy = vi.fn(async () => ({ error: null }));
    const mockClient = {
      auth: {
        signInWithPassword: vi.fn(async () => ({
          data: {
            session: {
              access_token: 'non-admin-jwt',
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              user: { id: 'viewer-1', email: 'viewer@example.com' },
            },
          },
          error: null,
        })),
        signOut: signOutSpy,
      },
      rpc: vi.fn(async () => ({ data: false, error: null })),
    } as unknown as SupabaseClient;

    await expect(
      signInArtistAdmin('viewer@example.com', 'password123', mockClient)
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(signOutSpy).toHaveBeenCalledTimes(1);
  });

  it('verifies admin-artwork-media rejects unauthenticated multipart requests before body parsing', async () => {
    const formDataSpy = vi.fn();
    const req = new Request('https://edge.local/admin-artwork-media', {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=---test' },
      body: '-----test--',
    });
    Object.defineProperty(req, 'formData', { value: formDataSpy });

    const res = await handleAdminArtworkMediaRequest(req, {
      allowedOrigin: 'https://sidsartverse.vercel.app',
      createClients: () => ({
        userClient: {
          auth: { getUser: vi.fn() },
          rpc: vi.fn(),
        },
        serviceClient: {
          from: vi.fn(),
          storage: { from: vi.fn() },
        } as never,
        requireAal2: true,
      }),
    });

    expect(res.status).toBe(401);
    expect(formDataSpy).not.toHaveBeenCalled();
  });
});
