import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthChangeEvent, Session, SupabaseClient } from '@supabase/supabase-js';
import type { Artwork } from '../../types/artwork';
import type { FrameMolding } from '../../types/framing';
import type { JournalEntry } from '../../types/journal';
import type { ArtistSettings } from '../../types/settings';
import type { ArtworkStorageAdapter, RepositoryProvider } from '../../repositories/interfaces';
import {
  getRepositoryProvider,
  resetRepositoryProviderCache,
  resolveConfiguredProviderKind,
  setRepositoryProviderForTesting,
} from '../../repositories/provider';
import { evaluateAdminAuthStatus } from '../../services/authService';
import { AdminAuthGate } from '../../components/admin/AdminAuthGate';
import { HomePage } from '../../pages/HomePage';
import { ArtworkDetailPage } from '../../pages/ArtworkDetailPage';
import { JournalDetailPage } from '../../pages/JournalDetailPage';
import { FrameManager } from '../../components/admin/FrameManager';
import { JournalManager } from '../../components/admin/JournalManager';
import { SettingsManager } from '../../components/admin/SettingsManager';
import { ArtworkManager } from '../../components/admin/ArtworkManager';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSampleSettings(overrides?: Partial<ArtistSettings>): ArtistSettings {
  return {
    artistName: "Sid's Artverse Staging",
    displayArtistName: 'Siddhesh Gaonkar',
    studioTitle: 'Original Works & Framing Atelier',
    tagline: 'Where imagination becomes art.',
    heroHeadline: 'Where imagination becomes art.',
    artistBiography: 'Studio bio',
    artistPhilosophy: 'Studio philosophy',
    paintingTechniques: 'Oil and acrylic',
    exhibitionInfo: 'Goa studio',
    artistPortraitUrl: '',
    whatsappNumber: '+91 87932 42979',
    email: 'studio@sidsartverse.example',
    instagramUrl: 'https://instagram.com/sketchupsid',
    location: 'Goa, India',
    ...overrides,
  };
}

function makeSampleArtwork(overrides?: Partial<Artwork>): Artwork {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Konkan Monsoon Study',
    slug: 'konkan-monsoon-study',
    artistName: "Sid's Artverse",
    medium: 'Acrylic on Canvas',
    year: 2026,
    widthInches: 18,
    heightInches: 24,
    depthInches: 0.75,
    basePriceINR: 32000,
    status: 'available',
    isStretchedCanvas: true,
    imageUrl: 'https://cdn.example/artworks/111/display.webp',
    thumbnailUrl: 'https://cdn.example/artworks/111/thumb.webp',
    primaryImageId: '22222222-2222-4222-8222-222222222222',
    description: 'Atmospheric monsoon study on stretched cotton canvas.',
    provenance: "Original work from Sid's Artverse.",
    featured: true,
    category: 'Landscapes',
    isProvisional: false,
    ...overrides,
  };
}

function makeSampleJournal(overrides?: Partial<JournalEntry>): JournalEntry {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Layering Mineral Pigments',
    slug: 'layering-mineral-pigments',
    excerpt: 'Notes on slow drying glazes in humid coastal weather.',
    content: 'First paragraph of studio reflections.\n\nSecond paragraph of notes.',
    status: 'published',
    createdAt: '2026-06-01T10:00:00Z',
    updatedAt: '2026-06-02T10:00:00Z',
    publishedAt: '2026-06-02T10:00:00Z',
    tags: ['Pigments', 'Studio'],
    ...overrides,
  };
}

function makeSampleFrame(overrides?: Partial<FrameMolding>): FrameMolding {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    sku: 'GOA-OAK-01',
    name: 'Gallery Natural Oak',
    style: 'Natural Oak',
    borderWidthInches: 1.5,
    depthInches: 1.25,
    pricePerRunningFootINR: 420,
    primaryColorHex: '#C9AA80',
    secondaryColorHex: '#9C7B52',
    grainPattern: 'wood-oak',
    isFloater: false,
    compatibleWithCanvas: true,
    description: 'Solid kiln-dried oak.',
    ...overrides,
  };
}

function createMockSupabaseProvider(overrides?: {
  artworks?: Artwork[];
  frames?: FrameMolding[];
  journals?: JournalEntry[];
  settings?: ArtistSettings;
  storage?: Partial<ArtworkStorageAdapter>;
}): RepositoryProvider {
  let artworks = [...(overrides?.artworks ?? [makeSampleArtwork()])];
  let frames = [...(overrides?.frames ?? [makeSampleFrame()])];
  let journals = [...(overrides?.journals ?? [makeSampleJournal()])];
  let settings = overrides?.settings ?? makeSampleSettings();

  const storage: ArtworkStorageAdapter = {
    resolvePublicUrl: (p) => p ?? '',
    getOriginalSignedUrl: vi.fn(async (imageId: string, expiresInSeconds = 180) => ({
      signedUrl: `https://staging.supabase.co/storage/v1/object/sign/artwork-originals/${imageId}?token=signed-ttl-${expiresInSeconds}`,
      expiresInSeconds,
    })),
    uploadArtworkMedia: vi.fn(async (params) => ({
      imageId: '99999999-9999-4999-8999-999999999999',
      artworkId: params.artworkId,
      displayUrl: `https://cdn.example/artworks/${params.artworkId}/display.webp`,
      thumbnailUrl: `https://cdn.example/artworks/${params.artworkId}/thumb.webp`,
    })),
    replaceArtworkMedia: vi.fn(async (params) => ({
      imageId: params.imageId,
      artworkId: artworks[0]?.id ?? '11111111-1111-4111-8111-111111111111',
      displayUrl: 'https://cdn.example/artworks/replaced/display.webp',
      thumbnailUrl: 'https://cdn.example/artworks/replaced/thumb.webp',
    })),
    uploadEditorialMedia: vi.fn(async (params) => ({
      publicPath:
        params.scope === 'journal'
          ? `journal/${params.entryId}/99999999-9999-4999-8999-999999999999/display.webp`
          : 'studio/99999999-9999-4999-8999-999999999999/display.webp',
      publicUrl:
        params.scope === 'journal'
          ? `https://cdn.example/journal/${params.entryId}/99999999-9999-4999-8999-999999999999/display.webp`
          : 'https://cdn.example/studio/99999999-9999-4999-8999-999999999999/display.webp',
      width: 1200,
      height: 900,
    })),
    deleteArtworkMedia: vi.fn(async () => true),
    ...overrides?.storage,
  };

  return {
    kind: 'supabase',
    artworks: {
      getAll: vi.fn(async () => [...artworks]),
      getById: vi.fn(async (id: string) => artworks.find((a) => a.id === id) ?? null),
      getBySlug: vi.fn(async (slug: string) => artworks.find((a) => a.slug === slug) ?? null),
      getMediums: vi.fn(async () => Array.from(new Set(artworks.map((a) => a.medium)))),
      getCategories: vi.fn(async () => Array.from(new Set(artworks.map((a) => a.category ?? '')))),
      create: vi.fn(async (input) => {
        const created: Artwork = { ...input, id: input.id ?? '55555555-5555-4555-8555-555555555555' };
        artworks = [...artworks, created];
        return created;
      }),
      update: vi.fn(async (id, patch) => {
        artworks = artworks.map((a) => (a.id === id ? { ...a, ...patch } : a));
        return artworks.find((a) => a.id === id)!;
      }),
      delete: vi.fn(async (id) => {
        artworks = artworks.filter((a) => a.id !== id);
        return true;
      }),
    },
    frames: {
      getAll: vi.fn(async () => [...frames]),
      getById: vi.fn(async (id: string) => frames.find((f) => f.id === id) ?? null),
      getBySku: vi.fn(async (sku: string) => frames.find((f) => f.sku === sku) ?? null),
      listCompatibleForArtwork: vi.fn(async () => [...frames]),
      create: vi.fn(async (input) => {
        const created: FrameMolding = { ...input, id: input.id ?? '66666666-6666-4666-8666-666666666666' };
        frames = [...frames, created];
        return created;
      }),
      update: vi.fn(async (id, patch) => {
        frames = frames.map((f) => (f.id === id ? { ...f, ...patch } : f));
        return frames.find((f) => f.id === id)!;
      }),
      delete: vi.fn(async (id) => {
        frames = frames.filter((f) => f.id !== id);
        return true;
      }),
    },
    settings: {
      getSettings: vi.fn(async () => ({ ...settings })),
      updateSettings: vi.fn(async (patch) => {
        settings = { ...settings, ...patch };
        return { ...settings };
      }),
      getAll: vi.fn(async () => [{ ...settings }]),
      getById: vi.fn(async () => ({ ...settings })),
      create: vi.fn(async (patch) => {
        settings = { ...settings, ...patch };
        return { ...settings };
      }),
      update: vi.fn(async (_id, patch) => {
        settings = { ...settings, ...patch };
        return { ...settings };
      }),
      delete: vi.fn(async () => false),
    },
    journal: {
      getAll: vi.fn(async () => [...journals]),
      listPublished: vi.fn(async () => journals.filter((j) => j.status === 'published')),
      getById: vi.fn(async (id: string) => journals.find((j) => j.id === id) ?? null),
      getBySlug: vi.fn(async (slug: string) => journals.find((j) => j.slug === slug) ?? null),
      create: vi.fn(async (input) => {
        const now = new Date().toISOString();
        const created: JournalEntry = {
          id: input.id ?? '77777777-7777-4777-8777-777777777777',
          title: input.title,
          slug: input.slug || 'new-entry',
          excerpt: input.excerpt,
          content: input.content,
          status: input.status,
          tags: input.tags,
          createdAt: now,
          updatedAt: now,
          publishedAt: input.status === 'published' ? now : undefined,
        };
        journals = [...journals, created];
        return created;
      }),
      update: vi.fn(async (id, patch) => {
        journals = journals.map((j) => (j.id === id ? { ...j, ...patch } : j));
        return journals.find((j) => j.id === id)!;
      }),
      publish: vi.fn(async (id) => {
        journals = journals.map((j) =>
          j.id === id ? { ...j, status: 'published', publishedAt: '2026-06-10T10:00:00Z' } : j
        );
        return journals.find((j) => j.id === id)!;
      }),
      unpublish: vi.fn(async (id) => {
        journals = journals.map((j) => (j.id === id ? { ...j, status: 'draft' } : j));
        return journals.find((j) => j.id === id)!;
      }),
      delete: vi.fn(async (id) => {
        journals = journals.filter((j) => j.id !== id);
        return true;
      }),
    },
    inquiries: {
      getAll: vi.fn(async () => []),
      getById: vi.fn(async () => null),
      create: vi.fn(),
      update: vi.fn(),
      updateStatus: vi.fn(),
      delete: vi.fn(async () => false),
      exportLeads: vi.fn(async () => '[]'),
    },
    inventory: {
      getAll: vi.fn(async () => []),
      getById: vi.fn(async () => null),
      getByArtworkId: vi.fn(async () => null),
      getByPrintSizeId: vi.fn(async () => null),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(async () => false),
      reserve: vi.fn(),
      release: vi.fn(),
      confirmSale: vi.fn(),
    },
    orders: {
      getAll: vi.fn(async () => []),
      getById: vi.fn(async () => null),
      getByOrderNumber: vi.fn(async () => null),
      getByCustomerId: vi.fn(async () => []),
      create: vi.fn(),
      update: vi.fn(),
      updateStatus: vi.fn(),
      delete: vi.fn(async () => false),
    },
    customers: {
      getAll: vi.fn(async () => []),
      getById: vi.fn(async () => null),
      getByAuthUserId: vi.fn(async () => null),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(async () => false),
      listAddresses: vi.fn(async () => []),
      saveAddress: vi.fn(),
      deleteAddress: vi.fn(async () => false),
    },
    storage,
    getHealth: async () => ({
      provider: 'supabase',
      configured: true,
      persistedToLocalStorage: false,
      estimatedBytesUsed: 0,
      quotaWarning: null,
    }),
  };
}

function createMockSupabaseAuthClient(options?: {
  session?: Session | null;
  isAdmin?: boolean;
  isAal2?: boolean;
  currentLevel?: 'aal1' | 'aal2' | null;
  nextLevel?: 'aal1' | 'aal2' | null;
  verifiedFactors?: Array<{ id: string; friendly_name?: string | null; factor_type: string; status: 'verified' | 'unverified' }>;
  signInAsAdmin?: boolean;
}) {
  let currentSession: Session | null = options?.session ?? null;
  let isAdmin = options?.isAdmin ?? false;
  let isAal2 = options?.isAal2 ?? false;
  let currentLevel = options?.currentLevel ?? (currentSession ? 'aal1' : null);
  let nextLevel = options?.nextLevel ?? (currentSession ? 'aal1' : null);
  const factors = [...(options?.verifiedFactors ?? [])];
  const listeners = new Set<(event: AuthChangeEvent, session: Session | null) => void>();

  const makeSession = (email: string, userId = 'admin-uuid-1'): Session =>
    ({
      access_token: 'mock-access-token',
      refresh_token: 'mock-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: {
        id: userId,
        email,
        aud: 'authenticated',
        role: 'authenticated',
        app_metadata: {},
        user_metadata: {},
        created_at: '2026-01-01T00:00:00Z',
      },
    }) as Session;

  const client = {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: currentSession }, error: null })),
      getUser: vi.fn(async () => ({
        data: { user: currentSession?.user ?? null },
        error: currentSession ? null : { message: 'No session' },
      })),
      signInWithPassword: vi.fn(async ({ email }: { email: string; password: string }) => {
        const nextSess = makeSession(email, options?.signInAsAdmin === false ? 'customer-uuid' : 'admin-uuid-1');
        currentSession = nextSess;
        isAdmin = options?.signInAsAdmin ?? true;
        currentLevel = 'aal1';
        nextLevel = factors.length > 0 ? 'aal2' : 'aal1';
        return { data: { session: nextSess, user: nextSess.user }, error: null };
      }),
      signOut: vi.fn(async () => {
        currentSession = null;
        return { error: null };
      }),
      onAuthStateChange: vi.fn((cb: (event: AuthChangeEvent, session: Session | null) => void) => {
        listeners.add(cb);
        return {
          data: {
            subscription: {
              unsubscribe: () => listeners.delete(cb),
            },
          },
        };
      }),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({
          data: { currentLevel, nextLevel, currentAuthenticationMethods: [] },
          error: null,
        })),
        listFactors: vi.fn(async () => ({
          data: { totp: factors, all: factors },
          error: null,
        })),
        enroll: vi.fn(async () => {
          factors.push({
            id: 'totp-factor-1',
            friendly_name: "Sid's Artverse Studio",
            factor_type: 'totp',
            status: 'verified',
          });
          return {
            data: {
              id: 'totp-factor-1',
              type: 'totp',
              totp: {
                qr_code: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
                secret: 'JBSWY3DPEHPK3PXP',
                uri: 'otpauth://totp/SidsArtverse:admin@studio.example?secret=JBSWY3DPEHPK3PXP',
              },
            },
            error: null,
          };
        }),
        challenge: vi.fn(async () => ({
          data: { id: 'challenge-1' },
          error: null,
        })),
        verify: vi.fn(async ({ code }: { factorId: string; challengeId: string; code: string }) => {
          if (code !== '123456') {
            return { data: null, error: { message: 'Invalid TOTP verification code.' } };
          }
          currentLevel = 'aal2';
          nextLevel = 'aal2';
          isAal2 = true;
          return { data: {}, error: null };
        }),
      },
    },
    rpc: vi.fn(async (fn: string) => {
      if (fn === 'is_artist_admin') return { data: isAdmin, error: null };
      if (fn === 'is_artist_admin_aal2') return { data: isAdmin && isAal2, error: null };
      return { data: null, error: { message: 'Unknown RPC' } };
    }),
    emitAuthEvent: (event: AuthChangeEvent, session: Session | null) => {
      currentSession = session;
      for (const listener of listeners) {
        listener(event, session);
      }
    },
  };

  return client as unknown as SupabaseClient & {
    emitAuthEvent: (event: AuthChangeEvent, session: Session | null) => void;
    makeSession: (email: string) => Session;
  };
}

describe('Phase 4.5B: Explicit Provider, Admin Auth + MFA/AAL2, Async Repositories & Storage', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    sessionStorage.clear();
    resetRepositoryProviderCache();
    vi.stubGlobal('scrollTo', () => {});
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    resetRepositoryProviderCache();
    vi.restoreAllMocks();
  });

  it('resolves explicit VITE_DATA_PROVIDER values, preserves local default, and rejects invalid config', () => {
    expect(resolveConfiguredProviderKind({ VITE_DATA_PROVIDER: undefined })).toBe('local');
    expect(resolveConfiguredProviderKind({ VITE_DATA_PROVIDER: '   ' })).toBe('local');
    expect(resolveConfiguredProviderKind({ VITE_DATA_PROVIDER: 'LOCAL' })).toBe('local');
    expect(resolveConfiguredProviderKind({ VITE_DATA_PROVIDER: 'supabase' })).toBe('supabase');

    expect(() =>
      resolveConfiguredProviderKind({ VITE_DATA_PROVIDER: 'firebase' })
    ).toThrowError(/Invalid VITE_DATA_PROVIDER/i);

    const supabaseProvider = getRepositoryProvider(undefined, {
      VITE_DATA_PROVIDER: 'supabase',
      VITE_SUPABASE_URL: 'https://medevquytqjeclzzdxzr.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_valid_test_key',
    });
    expect(supabaseProvider.kind).toBe('supabase');
    expect(supabaseProvider.storage).toBeDefined();

    // Fails closed if supabase provider requested without valid env (no localStorage fallback)
    expect(() =>
      getRepositoryProvider(undefined, {
        VITE_DATA_PROVIDER: 'supabase',
        VITE_SUPABASE_URL: '',
        VITE_SUPABASE_PUBLISHABLE_KEY: '',
      })
    ).toThrowError(/Missing Supabase/i);
  });

  it('protects /admin in Supabase mode: rejects unauthenticated, non-admin, expired sessions, and signs in admin', async () => {
    const provider = createMockSupabaseProvider();
    setRepositoryProviderForTesting(provider);

    // 1. Unauthenticated visitor sees Sign-In screen (no registration link, no admin data)
    const anonClient = createMockSupabaseAuthClient({ session: null });
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={<AdminAuthGate providerOverride={provider} supabaseClientOverride={anonClient} />}
            />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Artist Administrator Sign In');
    expect(container.textContent).toContain('Public registration is disabled');
    expect(container.textContent).not.toContain('Artwork Catalogue');

    // 2. Customer session (non-admin) sees explicit 403 Unauthorized screen
    const customerSession = {
      access_token: 'cust-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'cust-1', email: 'visitor@example.com' },
    } as Session;
    const customerClient = createMockSupabaseAuthClient({
      session: customerSession,
      isAdmin: false,
    });
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={<AdminAuthGate providerOverride={provider} supabaseClientOverride={customerClient} />}
            />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('403 · Unauthorized');
    expect(container.textContent).toContain('visitor@example.com');
    expect(container.textContent).not.toContain('Artwork Catalogue');

    // 3. Valid admin sign-in unlocks Authenticated Studio Session, and SIGNED_OUT expiry locks back out
    const loginClient = createMockSupabaseAuthClient({ session: null, signInAsAdmin: true });
    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={<AdminAuthGate providerOverride={provider} supabaseClientOverride={loginClient} />}
            />
          </Routes>
        </MemoryRouter>
      );
    });

    const emailInput = container.querySelector('#admin-email') as HTMLInputElement;
    const passInput = container.querySelector('#admin-password') as HTMLInputElement;
    const form = container.querySelector('form')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(emailInput, 'artist@sidsartverse.in');
      emailInput.dispatchEvent(new Event('input', { bubbles: true }));
      setter.call(passInput, 'strong-studio-pass');
      passInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(container.textContent).toContain('Authenticated Studio Session');
    expect(container.textContent).toContain('artist@sidsartverse.in');
    expect(container.textContent).toContain('Artwork Catalogue (1)');

    // Session expiration / sign-out event immediately revokes access
    await act(async () => {
      loginClient.emitAuthEvent('SIGNED_OUT', null);
    });
    expect(container.textContent).toContain('Artist Administrator Sign In');
    expect(container.textContent).toContain('session ended or expired');
    expect(container.textContent).not.toContain('Artwork Catalogue');
  });

  it('enforces MFA AAL2 verification when TOTP is enrolled or policy is required, plus expired timestamp check', async () => {
    const expiredSession = {
      access_token: 'old',
      expires_at: Math.floor(Date.now() / 1000) - 60,
      user: { id: 'admin-1', email: 'artist@sidsartverse.in' },
    } as Session;
    const expiredClient = createMockSupabaseAuthClient({ session: expiredSession, isAdmin: true });
    expect(await evaluateAdminAuthStatus(expiredClient)).toEqual({
      state: 'unauthenticated',
      reason: 'session_expired',
    });

    const provider = createMockSupabaseProvider();
    setRepositoryProviderForTesting(provider);

    const aal1Session = {
      access_token: 'aal1-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'admin-1', email: 'artist@sidsartverse.in' },
    } as Session;

    const mfaClient = createMockSupabaseAuthClient({
      session: aal1Session,
      isAdmin: true,
      isAal2: false,
      currentLevel: 'aal1',
      nextLevel: 'aal2',
      verifiedFactors: [
        { id: 'factor-totp-1', friendly_name: 'Phone Auth', factor_type: 'totp', status: 'verified' },
      ],
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={<AdminAuthGate providerOverride={provider} supabaseClientOverride={mfaClient} />}
            />
          </Routes>
        </MemoryRouter>
      );
    });

    expect(container.textContent).toContain('Verify Authenticator Code');
    const codeInput = container.querySelector('#mfa-code') as HTMLInputElement;
    const mfaForm = container.querySelector('form')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(codeInput, '123456');
      codeInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      mfaForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(container.textContent).toContain('MFA AAL2 Verified');
    expect(container.textContent).toContain('Artwork Catalogue (1)');

    // Also test AAL2 policy with 0 factors -> triggers TOTP QR Enrollment wizard
    const enrollClient = createMockSupabaseAuthClient({
      session: aal1Session,
      isAdmin: true,
      isAal2: false,
      currentLevel: 'aal1',
      nextLevel: 'aal1',
      verifiedFactors: [],
    });

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route
              path="/admin"
              element={
                <AdminAuthGate
                  providerOverride={provider}
                  supabaseClientOverride={enrollClient}
                  requireAal2Override={true}
                />
              }
            />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Enroll Two-Factor Authentication');
    const setupBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Set Up Authenticator App')
    ) as HTMLButtonElement;
    await act(async () => {
      setupBtn.click();
    });
    expect(container.textContent).toContain('JBSWY3DPEHPK3PXP');
  });

  it('migrates public pages to async repositories with retry, not-found, draft protection, and stale-response cancellation', async () => {
    const baseProvider = createMockSupabaseProvider({
      journals: [
        makeSampleJournal(),
        makeSampleJournal({
          id: 'draft-1',
          slug: 'secret-studio-draft',
          title: 'Secret Unfinished Essay',
          status: 'draft',
          publishedAt: undefined,
        }),
      ],
    });

    // 1. Error + explicit retry (no localStorage fallback)
    const slowDeferred = createDeferred<Artwork[]>();
    let callCount = 0;
    const controlledProvider: RepositoryProvider = {
      ...baseProvider,
      artworks: {
        ...baseProvider.artworks,
        getAll: vi.fn(() => {
          callCount += 1;
          if (callCount === 1) return Promise.reject(new Error('Staging database connection failed.'));
          if (callCount === 2) return slowDeferred.promise;
          return Promise.resolve([makeSampleArtwork({ title: 'Recovered Monsoon Study' })]);
        }),
      },
    };
    setRepositoryProviderForTesting(controlledProvider);

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Staging database connection failed.');
    expect(container.textContent).toContain('Retry Loading Gallery');
    expect(container.textContent).not.toContain('Chhatrapati Shivaji Maharaj'); // Did NOT fall back to local seed!

    // Now verify stale-response cancellation: slow initial HomePage load vs fast fresh mount / navigation
    let slowCalled = false;
    const secondDeferred = createDeferred<Artwork[]>();
    const staleTestProvider: RepositoryProvider = {
      ...baseProvider,
      artworks: {
        ...baseProvider.artworks,
        getAll: vi.fn(() => {
          if (!slowCalled) {
            slowCalled = true;
            return secondDeferred.promise;
          }
          return Promise.resolve([makeSampleArtwork({ title: 'Recovered Monsoon Study' })]);
        }),
      },
    };
    setRepositoryProviderForTesting(staleTestProvider);
    await act(async () => {
      root.render(
        <MemoryRouter key="stale-1" initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    await act(async () => {
      root.render(
        <MemoryRouter key="stale-2" initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Recovered Monsoon Study');
    // Late resolution of first stale request MUST NOT overwrite newer Recovered Monsoon Study
    await act(async () => {
      secondDeferred.resolve([makeSampleArtwork({ title: 'Stale Old Artwork' })]);
    });
    expect(container.textContent).toContain('Recovered Monsoon Study');
    expect(container.textContent).not.toContain('Stale Old Artwork');

    // Verify retry recovery in HomePage when Retry button is clicked after initial failure
    let failFirst = true;
    const retryProvider: RepositoryProvider = {
      ...baseProvider,
      artworks: {
        ...baseProvider.artworks,
        getAll: vi.fn(() => {
          if (failFirst) {
            failFirst = false;
            return Promise.reject(new Error('Temporary network hiccup.'));
          }
          return Promise.resolve([makeSampleArtwork({ title: 'Recovered Via Retry Button' })]);
        }),
      },
    };
    setRepositoryProviderForTesting(retryProvider);
    await act(async () => {
      root.render(
        <MemoryRouter key="retry-test" initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<HomePage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Temporary network hiccup.');
    const retryBtn2 = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry Loading Gallery')
    ) as HTMLButtonElement;
    await act(async () => {
      retryBtn2.click();
    });
    expect(container.textContent).toContain('Recovered Via Retry Button');

    // Verify ArtworkDetailPage & JournalDetailPage draft isolation
    setRepositoryProviderForTesting(baseProvider);
    await act(async () => {
      root.render(
        <MemoryRouter key="journal-draft" initialEntries={['/journal/secret-studio-draft']}>
          <Routes>
            <Route path="/journal/:slug" element={<JournalDetailPage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Journal Entry Not Found');
    expect(container.textContent).not.toContain('Secret Unfinished Essay');

    await act(async () => {
      root.render(
        <MemoryRouter key="artwork-not-found" initialEntries={['/artwork/nonexistent-work']}>
          <Routes>
            <Route path="/artwork/:slug" element={<ArtworkDetailPage />} />
          </Routes>
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Artwork Not Found');
  });

  it('wires Admin managers (Artwork, Storage upload + signed URL, Frame, Journal, Settings) to async repositories', async () => {
    const provider = createMockSupabaseProvider();
    setRepositoryProviderForTesting(provider);

    await act(async () => {
      root.render(
        <MemoryRouter>
          <ArtworkManager />
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Konkan Monsoon Study');

    // View Private Original via signed URL endpoint
    const origBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Original'
    ) as HTMLButtonElement;
    await act(async () => {
      origBtn.click();
    });
    expect(provider.storage!.getOriginalSignedUrl).toHaveBeenCalledWith(
      '22222222-2222-4222-8222-222222222222',
      180
    );
    expect(container.textContent).toContain('Private Original (180s TTL)');

    // Delete Storage Media in edit view
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Edit')
    ) as HTMLButtonElement;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => {
      editBtn.click();
    });
    const delMediaBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Remove Storage Media')
    ) as HTMLButtonElement;
    await act(async () => {
      delMediaBtn.click();
    });
    expect(provider.storage!.deleteArtworkMedia).toHaveBeenCalledWith(
      '22222222-2222-4222-8222-222222222222'
    );

    // FrameManager async create
    await act(async () => {
      root.render(
        <MemoryRouter>
          <FrameManager />
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Frame Mouldings (1)');
    expect(container.textContent).toContain('Gallery Natural Oak');

    // JournalManager async load & publish
    await act(async () => {
      root.render(
        <MemoryRouter>
          <JournalManager />
        </MemoryRouter>
      );
    });
    expect(container.textContent).toContain('Studio Journal (1)');
    expect(container.textContent).toContain('Layering Mineral Pigments');

    // SettingsManager async load & save
    await act(async () => {
      root.render(
        <MemoryRouter>
          <SettingsManager />
        </MemoryRouter>
      );
    });
    const saveSettingsForm = container.querySelector('form')!;
    await act(async () => {
      saveSettingsForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(provider.settings.updateSettings).toHaveBeenCalled();
    expect(container.textContent).toContain('Settings Saved');
  });

  it('uploads WebP derivatives to Supabase Storage on artwork creation and fails closed when WebP encoding fails', async () => {
    const provider = createMockSupabaseProvider();
    setRepositoryProviderForTesting(provider);

    // Mock FileReader & Image & Canvas for deterministic WebP derivative encoding in jsdom
    const origFileReader = globalThis.FileReader;
    const origImage = globalThis.Image;
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
        queueMicrotask(() => this.onload?.());
      }
    }
    class MockImage {
      naturalWidth = 1600;
      naturalHeight = 1200;
      width = 1600;
      height = 1200;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    globalThis.FileReader = MockFileReader as unknown as typeof FileReader;
    globalThis.Image = MockImage as unknown as typeof Image;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
      drawImage: vi.fn(),
    })) as unknown as HTMLCanvasElement['getContext']);
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb) =>
        cb(
          new Blob(
            [new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x04, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])],
            { type: 'image/webp' }
          )
        )
      );

    try {
      await act(async () => {
        root.render(
          <MemoryRouter>
            <ArtworkManager />
          </MemoryRouter>
        );
      });

      const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Add Artwork')
      ) as HTMLButtonElement;
      await act(async () => {
        addBtn.click();
      });

      const titleInput = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const fileInput = container.querySelector('form input[type="file"]') as HTMLInputElement;
      const jpegFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'sunset.jpg', {
        type: 'image/jpeg',
      });

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(titleInput, 'Arabian Sea Twilight');
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
        Object.defineProperty(fileInput, 'files', { value: [jpegFile], configurable: true });
        fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(container.textContent).toContain('Ready for Supabase Storage upload');

      const artForm = container.querySelector('form')!;
      await act(async () => {
        artForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 20));
      });

      expect(provider.artworks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Arabian Sea Twilight',
          imageUrl: '',
        })
      );
      expect(provider.storage!.uploadArtworkMedia).toHaveBeenCalledWith(
        expect.objectContaining({
          artworkId: '55555555-5555-4555-8555-555555555555',
          originalFile: jpegFile,
        })
      );

      // Fail closed when WebP encoding is unavailable (never copy raw JPEG into public URL)
      toBlobSpy.mockImplementation((cb) => cb(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' })));
      await act(async () => {
        addBtn.click();
      });
      const titleInput2 = container.querySelector('form input[type="text"]') as HTMLInputElement;
      const fileInput2 = container.querySelector('form input[type="file"]') as HTMLInputElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(titleInput2, 'Should Not Bypass WebP');
        titleInput2.dispatchEvent(new Event('input', { bubbles: true }));
        Object.defineProperty(fileInput2, 'files', { value: [jpegFile], configurable: true });
        fileInput2.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(container.textContent).toContain('WebP encoding is not supported');
    } finally {
      globalThis.FileReader = origFileReader;
      globalThis.Image = origImage;
    }
  });
});
