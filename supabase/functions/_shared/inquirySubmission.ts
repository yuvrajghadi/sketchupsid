// ============================================================================
// Sid's Artverse — Shared Public Inquiry Validation & Transactional Submission
// Web-standard TypeScript (compatible with Deno Edge Runtime & Vitest).
// Hardened in Phase 4.4E:
//   - Only trusts Cloudflare `cf-connecting-ip` on managed Supabase Cloud
//     (removes spoofable `x-real-ip` fallback & ignores `x-forwarded-for`).
//   - RFC-accurate IPv4 & IPv6 parser/normalizer (rejects `:::`, supports IPv4-mapped IPv6).
//   - Secondary phone bucket is bound to trusted IP bucket & applied ONLY after
//     validation succeeds (eliminates unauthenticated victim phone griefing).
//   - `P0002 ARTWORK_NOT_FOUND` commits rate-limit charge outside rolled-back RPC.
// ============================================================================

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;

export const MAX_INQUIRY_REQUEST_BYTES = 32 * 1024; // 32 KiB
export const DEFAULT_INQUIRY_RATE_LIMIT_MAX = 5;
export const DEFAULT_INQUIRY_RATE_LIMIT_WINDOW_SECONDS = 900; // 15 minutes
export const DEFAULT_IDEMPOTENCY_TTL_SECONDS = 86400; // 24 hours

export class InquirySubmissionError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(code: string, message: string, status = 400, retryAfterSeconds?: number) {
    super(message);
    this.name = 'InquirySubmissionError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export type DbInquiryType = 'artwork' | 'custom_framing' | 'commission' | 'general';
export type DbInquirySource = 'website' | 'whatsapp' | 'other';

export interface ValidatedPublicInquiryPayload {
  customerName: string;
  phone: string;
  email: string | null;
  inquiryType: DbInquiryType;
  artworkId: string | null;
  subject: string | null;
  message: string;
  mediumRequest: string | null;
  requestedWidth: number | null;
  requestedHeight: number | null;
  source: DbInquirySource;
  idempotencyKey: string | null;
  framingSnapshot: Record<string, unknown> | null;
  estimatedTotalPaise: number | null;
}

export interface SubmitPublicInquiryRpcRow {
  id: string;
  inquiry_number: string;
  customer_id: string;
  artwork_id: string | null;
  inquiry_type: string;
  status: string;
  created_at: string;
  updated_at: string;
  deduplicated: boolean;
}

export interface PublicInquiryRpcClient {
  rpc: (
    fn: 'submit_public_inquiry' | 'consume_inquiry_rate_limit',
    params: Record<string, unknown>
  ) => Promise<{
    data: SubmitPublicInquiryRpcRow | SubmitPublicInquiryRpcRow[] | null;
    error: { code?: string; message?: string; details?: string } | null;
  }>;
}

export interface PublicInquirySubmissionResponse {
  id: string;
  inquiryNumber: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  deduplicated: boolean;
}

const FORBIDDEN_PRIVILEGED_FIELDS = new Set([
  'status',
  'internalNotes',
  'internal_notes',
  'assignedTo',
  'assigned_to',
  'convertedOrderId',
  'converted_order_id',
  'customerId',
  'customer_id',
  'inquiryNumber',
  'inquiry_number',
]);

function readTrimmedString(value: unknown, maxLen: number, fieldName: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new InquirySubmissionError('INVALID_FIELD_TYPE', `${fieldName} must be a string.`, 400);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLen) {
    throw new InquirySubmissionError(
      'FIELD_TOO_LONG',
      `${fieldName} exceeds maximum length of ${maxLen} characters.`,
      400
    );
  }
  return trimmed;
}

function readOptionalPositiveNumber(value: unknown, max: number, fieldName: string): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) {
    throw new InquirySubmissionError(
      'INVALID_DIMENSION',
      `${fieldName} must be a positive number no greater than ${max}.`,
      400
    );
  }
  return Math.round(value * 100) / 100;
}

function mapInquiryType(rawType: unknown): DbInquiryType {
  if (rawType === undefined || rawType === null || rawType === '') return 'artwork';
  if (typeof rawType !== 'string') {
    throw new InquirySubmissionError('INVALID_INQUIRY_TYPE', 'inquiryType must be a string.', 400);
  }
  switch (rawType.trim()) {
    case 'acquisition':
    case 'artwork':
      return 'artwork';
    case 'custom_framing':
      return 'custom_framing';
    case 'commission_or_print':
    case 'commission':
      return 'commission';
    case 'general':
      return 'general';
    default:
      throw new InquirySubmissionError(
        'INVALID_INQUIRY_TYPE',
        `Unsupported inquiryType: ${rawType}`,
        400
      );
  }
}

function normalizeArtworkId(rawArtworkId: unknown): string | null {
  if (rawArtworkId === undefined || rawArtworkId === null) return null;
  if (typeof rawArtworkId !== 'string') {
    throw new InquirySubmissionError('INVALID_ARTWORK_ID', 'artworkId must be a UUID string or null.', 400);
  }
  const trimmed = rawArtworkId.trim();
  if (!trimmed || trimmed === 'commission' || trimmed === 'commission-custom') {
    return null;
  }
  if (!UUID_REGEX.test(trimmed)) {
    throw new InquirySubmissionError(
      'INVALID_ARTWORK_ID',
      'artworkId must be a valid UUID or omitted for general/commission inquiries.',
      400
    );
  }
  return trimmed.toLowerCase();
}

function normalizeSource(rawSource: unknown): DbInquirySource {
  if (rawSource === undefined || rawSource === null || rawSource === '') return 'website';
  if (rawSource === 'website' || rawSource === 'whatsapp' || rawSource === 'other') {
    return rawSource;
  }
  throw new InquirySubmissionError('INVALID_SOURCE', 'Unsupported inquiry source.', 400);
}

function extractFramingConfig(body: Record<string, unknown>): {
  framingSnapshot: Record<string, unknown> | null;
  estimatedTotalPaise: number | null;
} {
  const hasFramingFields =
    body.selectedFrameSKU !== undefined ||
    body.selectedFrameName !== undefined ||
    body.matboardWidth !== undefined ||
    body.matboardColor !== undefined ||
    body.glazing !== undefined ||
    body.printSize !== undefined ||
    body.artworkDimensions !== undefined ||
    body.priceBreakdown !== undefined ||
    body.totalPriceINR !== undefined;

  if (!hasFramingFields) {
    return { framingSnapshot: null, estimatedTotalPaise: null };
  }

  const snapshot: Record<string, unknown> = {};
  const artworkDimensions = readTrimmedString(body.artworkDimensions, 120, 'artworkDimensions');
  const selectedFrameSKU = readTrimmedString(body.selectedFrameSKU, 64, 'selectedFrameSKU');
  const selectedFrameName = readTrimmedString(body.selectedFrameName, 120, 'selectedFrameName');
  const matboardColor = readTrimmedString(body.matboardColor, 64, 'matboardColor');
  const glazing = readTrimmedString(body.glazing, 120, 'glazing');
  const printSize = readTrimmedString(body.printSize, 120, 'printSize');

  if (artworkDimensions) snapshot.artworkDimensions = artworkDimensions;
  if (selectedFrameSKU) snapshot.selectedFrameSKU = selectedFrameSKU;
  if (selectedFrameName) snapshot.selectedFrameName = selectedFrameName;
  if (matboardColor) snapshot.matboardColor = matboardColor;
  if (glazing) snapshot.glazing = glazing;
  if (printSize) snapshot.printSize = printSize;

  if (body.matboardWidth !== undefined && body.matboardWidth !== null) {
    if (
      typeof body.matboardWidth !== 'number' ||
      !Number.isFinite(body.matboardWidth) ||
      body.matboardWidth < 0 ||
      body.matboardWidth > 12
    ) {
      throw new InquirySubmissionError(
        'INVALID_MATBOARD_WIDTH',
        'matboardWidth must be a finite number between 0 and 12 inches.',
        400
      );
    }
    snapshot.matboardWidth = body.matboardWidth;
  }

  let estimatedTotalPaise: number | null = null;
  if (body.totalPriceINR !== undefined && body.totalPriceINR !== null) {
    if (
      typeof body.totalPriceINR !== 'number' ||
      !Number.isFinite(body.totalPriceINR) ||
      body.totalPriceINR < 0 ||
      body.totalPriceINR > 100_000_000
    ) {
      throw new InquirySubmissionError(
        'INVALID_TOTAL_PRICE',
        'totalPriceINR must be a non-negative finite INR amount.',
        400
      );
    }
    estimatedTotalPaise = Math.round(body.totalPriceINR * 100);
  }

  if (body.priceBreakdown !== undefined && body.priceBreakdown !== null) {
    if (typeof body.priceBreakdown !== 'object' || Array.isArray(body.priceBreakdown)) {
      throw new InquirySubmissionError(
        'INVALID_PRICE_BREAKDOWN',
        'priceBreakdown must be an object.',
        400
      );
    }
    const rawPb = body.priceBreakdown as Record<string, unknown>;
    const sanitizedBreakdown: Record<string, number> = {};
    const numericKeys = [
      'artworkBasePriceINR',
      'perimeterFeet',
      'billedPerimeterFeet',
      'frameCostINR',
      'matAreaSqFt',
      'matCostINR',
      'glazingAreaSqFt',
      'glazingCostINR',
      'outerWidthInches',
      'outerHeightInches',
      'framingSubtotalINR',
      'totalPriceINR',
    ];
    for (const key of numericKeys) {
      const val = rawPb[key];
      if (val !== undefined) {
        if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
          throw new InquirySubmissionError(
            'INVALID_PRICE_BREAKDOWN',
            `priceBreakdown.${key} must be a non-negative finite number.`,
            400
          );
        }
        sanitizedBreakdown[key] = val;
      }
    }
    snapshot.priceBreakdown = sanitizedBreakdown;
    if (estimatedTotalPaise === null && typeof sanitizedBreakdown.totalPriceINR === 'number') {
      estimatedTotalPaise = Math.round(sanitizedBreakdown.totalPriceINR * 100);
    }
  }

  const serializedSnapshotBytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
  if (serializedSnapshotBytes > 16384) {
    throw new InquirySubmissionError(
      'FRAMING_CONFIG_TOO_LARGE',
      'Framing configuration exceeds maximum allowed size.',
      400
    );
  }

  if (Object.keys(snapshot).length === 0 && estimatedTotalPaise === null) {
    return { framingSnapshot: null, estimatedTotalPaise: null };
  }

  return { framingSnapshot: snapshot, estimatedTotalPaise };
}

export function validatePublicInquiryPayload(raw: unknown): ValidatedPublicInquiryPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new InquirySubmissionError('INVALID_JSON', 'Request body must be a JSON object.', 400);
  }
  const body = raw as Record<string, unknown>;

  for (const key of Object.keys(body)) {
    if (FORBIDDEN_PRIVILEGED_FIELDS.has(key)) {
      throw new InquirySubmissionError(
        'FORBIDDEN_FIELDS',
        `Client cannot supply protected field "${key}".`,
        400
      );
    }
  }

  const customerName = readTrimmedString(body.customerName, 120, 'customerName');
  if (!customerName) {
    throw new InquirySubmissionError('MISSING_CUSTOMER_NAME', 'Customer name is required.', 400);
  }

  const phone = readTrimmedString(body.phone, 40, 'phone');
  if (!phone) {
    throw new InquirySubmissionError('MISSING_PHONE', 'Phone or WhatsApp number is required.', 400);
  }
  const phoneDigits = phone.replace(/[^\d]/g, '');
  if (phoneDigits.length < 7 || phoneDigits.length > 15) {
    throw new InquirySubmissionError(
      'INVALID_PHONE',
      'Phone number must contain between 7 and 15 digits.',
      400
    );
  }

  const email = readTrimmedString(body.email, 180, 'email')?.toLowerCase() ?? null;
  if (email && !EMAIL_REGEX.test(email)) {
    throw new InquirySubmissionError('INVALID_EMAIL', 'Please enter a valid email address.', 400);
  }

  const inquiryType = mapInquiryType(body.inquiryType);
  const artworkId = normalizeArtworkId(body.artworkId);
  const subject = readTrimmedString(body.subject ?? body.artworkTitle, 200, 'subject');
  const rawMessage = readTrimmedString(body.message ?? body.notes, 4000, 'message');
  const mediumRequest = readTrimmedString(body.mediumRequest, 120, 'mediumRequest');
  const requestedWidth = readOptionalPositiveNumber(body.requestedWidth, 1000, 'requestedWidth');
  const requestedHeight = readOptionalPositiveNumber(body.requestedHeight, 1000, 'requestedHeight');
  const source = normalizeSource(body.source);

  const idempotencyKey = readTrimmedString(body.idempotencyKey, 128, 'idempotencyKey');
  if (idempotencyKey && !IDEMPOTENCY_REGEX.test(idempotencyKey)) {
    throw new InquirySubmissionError(
      'INVALID_IDEMPOTENCY_KEY',
      'idempotencyKey contains unsupported characters or is too short.',
      400
    );
  }

  if (!rawMessage && (inquiryType === 'commission' || inquiryType === 'general')) {
    throw new InquirySubmissionError(
      'MISSING_MESSAGE',
      'Please share brief details for your commission or studio inquiry.',
      400
    );
  }

  const message = rawMessage ?? `Inquiry for ${subject ?? 'Studio Artwork'}`;
  const { framingSnapshot, estimatedTotalPaise } = extractFramingConfig(body);

  return {
    customerName,
    phone,
    email,
    inquiryType,
    artworkId,
    subject,
    message,
    mediumRequest,
    requestedWidth,
    requestedHeight,
    source,
    idempotencyKey,
    framingSnapshot,
    estimatedTotalPaise,
  };
}

function parseIpv4Octets(raw: string): number[] | null {
  const parts = raw.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return octets;
}

/**
 * Strictly validates and canonicalizes IPv4 and IPv6 literals (including valid
 * IPv4-mapped IPv6 addresses like `::ffff:192.0.2.1`) per RFC 4291.
 * Rejects malformed forms (`:::`, double `::`, >8 hextets, zones, whitespace).
 */
export function parseAndNormalizeIpLiteral(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.length > 45 || /[\s,%]/.test(trimmed)) return null;

  // 1. Plain IPv4
  if (!trimmed.includes(':')) {
    const octets = parseIpv4Octets(trimmed);
    return octets ? octets.join('.') : null;
  }

  // 2. IPv6 (with optional `::` compression and optional trailing IPv4 32-bit suffix)
  if (trimmed.includes(':::')) return null;
  const doubleColonParts = trimmed.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSegment = (segment: string, isTail: boolean): number[] | null => {
    if (segment === '') return [];
    if (segment.startsWith(':') || segment.endsWith(':')) return null;
    const tokens = segment.split(':');
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes('.')) {
        if (!isTail || i !== tokens.length - 1) return null;
        const v4 = parseIpv4Octets(tok);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  let hextets: number[];
  if (doubleColonParts.length === 2) {
    const left = parseSegment(doubleColonParts[0], false);
    const right = parseSegment(doubleColonParts[1], true);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    hextets = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    const all = parseSegment(trimmed, true);
    if (!all || all.length !== 8) return null;
    hextets = all;
  }

  return hextets.map((h) => h.toString(16).padStart(4, '0')).join(':');
}

async function sha256Prefixed(prefix: string, rawValue: string): Promise<string> {
  const data = new TextEncoder().encode(`${prefix}:${rawValue}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}:${hex.slice(0, 32)}`;
}

/**
 * Extracts a trusted client IP ONLY from `cf-connecting-ip`, which Cloudflare
 * overwrites on every edge request to managed Supabase Edge Functions.
 * Never trusts client-spoofable `x-forwarded-for` or unverified `x-real-ip`.
 * Returns null when absent outside recognized development mode (caller fails closed).
 */
export async function deriveRateLimitBucketKey(
  req: Request,
  options?: { isDevelopment?: boolean }
): Promise<string | null> {
  const normalizedIp = parseAndNormalizeIpLiteral(req.headers.get('cf-connecting-ip'));
  if (normalizedIp) {
    return sha256Prefixed('ip', `inquiry-ip-v2:${normalizedIp}`);
  }
  if (options?.isDevelopment === true) {
    return sha256Prefixed('ip', 'inquiry-ip-v2:dev-local');
  }
  return null;
}

/**
 * Derives the secondary normalized-phone rate-limit bucket strictly bound to
 * the caller's verified `ip:...` bucket so an attacker cannot lock out a victim's
 * phone number across unrelated networks or IPs.
 */
export async function derivePhoneRateLimitBucketKey(
  rawPhone: string,
  ipRateLimitKey: string | null
): Promise<string | null> {
  if (!ipRateLimitKey) return null;
  const digits = rawPhone.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return sha256Prefixed('ip-phone', `inquiry-ip-phone-v1:${ipRateLimitKey}:${digits}`);
}

export async function chargeInquiryRateLimit(
  serviceClient: PublicInquiryRpcClient,
  params: {
    ipRateLimitKey: string | null;
    phoneRateLimitKey: string | null;
    rateLimitMax: number;
    rateLimitWindowSeconds: number;
  }
): Promise<void> {
  if (!params.ipRateLimitKey && !params.phoneRateLimitKey) return;
  const { error } = await serviceClient.rpc('consume_inquiry_rate_limit', {
    p_ip_bucket_key: params.ipRateLimitKey,
    p_phone_bucket_key: params.phoneRateLimitKey,
    p_rate_limit_max: params.rateLimitMax,
    p_rate_limit_window_seconds: params.rateLimitWindowSeconds,
    p_retention_seconds: Math.max(params.rateLimitWindowSeconds, 86400),
  });
  if (error && (error.code === 'P0001' || (error.message ?? '').includes('RATE_LIMIT_EXCEEDED'))) {
    throw new InquirySubmissionError(
      'RATE_LIMITED',
      'Too many inquiry submissions from this connection. Please wait a few minutes and try again.',
      429,
      params.rateLimitWindowSeconds
    );
  }
}

export async function submitPublicInquiryWorkflow(
  deps: {
    serviceClient: PublicInquiryRpcClient;
    rateLimitKey: string | null;
    rateLimitMax?: number;
    rateLimitWindowSeconds?: number;
    idempotencyTtlSeconds?: number;
  },
  rawPayload: unknown
): Promise<PublicInquirySubmissionResponse> {
  const rateLimitMax = deps.rateLimitMax ?? DEFAULT_INQUIRY_RATE_LIMIT_MAX;
  const rateLimitWindowSeconds =
    deps.rateLimitWindowSeconds ?? DEFAULT_INQUIRY_RATE_LIMIT_WINDOW_SECONDS;
  const idempotencyTtlSeconds = deps.idempotencyTtlSeconds ?? DEFAULT_IDEMPOTENCY_TTL_SECONDS;

  let validated: ValidatedPublicInquiryPayload;
  try {
    validated = validatePublicInquiryPayload(rawPayload);
  } catch (err) {
    // Charge ONLY IP bucket on invalid payloads — never touch any phone bucket before validation passes (NEW-03)
    await chargeInquiryRateLimit(deps.serviceClient, {
      ipRateLimitKey: deps.rateLimitKey,
      phoneRateLimitKey: null,
      rateLimitMax,
      rateLimitWindowSeconds,
    });
    throw err;
  }

  const phoneRateLimitKey = await derivePhoneRateLimitBucketKey(
    validated.phone,
    deps.rateLimitKey
  );

  const { data, error } = await deps.serviceClient.rpc('submit_public_inquiry', {
    p_customer_name: validated.customerName,
    p_phone: validated.phone,
    p_email: validated.email,
    p_inquiry_type: validated.inquiryType,
    p_artwork_id: validated.artworkId,
    p_subject: validated.subject,
    p_message: validated.message,
    p_medium_request: validated.mediumRequest,
    p_requested_width: validated.requestedWidth,
    p_requested_height: validated.requestedHeight,
    p_source: validated.source,
    p_idempotency_key: validated.idempotencyKey,
    p_rate_limit_key: deps.rateLimitKey,
    p_rate_limit_max: rateLimitMax,
    p_rate_limit_window_seconds: rateLimitWindowSeconds,
    p_framing_snapshot: validated.framingSnapshot,
    p_estimated_total_paise: validated.estimatedTotalPaise,
    p_phone_rate_limit_key: phoneRateLimitKey,
    p_idempotency_ttl_seconds: idempotencyTtlSeconds,
  });

  if (error) {
    const msg = error.message ?? '';
    if (error.code === 'P0001' || msg.includes('RATE_LIMIT_EXCEEDED')) {
      throw new InquirySubmissionError(
        'RATE_LIMITED',
        'Too many inquiry submissions from this connection. Please wait a few minutes and try again.',
        429,
        rateLimitWindowSeconds
      );
    }
    if (
      error.code === 'P0003' ||
      msg.includes('IDEMPOTENCY_CONFLICT') ||
      msg.includes('IDEMPOTENCY_EXPIRED')
    ) {
      await chargeInquiryRateLimit(deps.serviceClient, {
        ipRateLimitKey: deps.rateLimitKey,
        phoneRateLimitKey,
        rateLimitMax,
        rateLimitWindowSeconds,
      });
      throw new InquirySubmissionError(
        'IDEMPOTENCY_CONFLICT',
        'This inquiry reference key expired or conflicts with a different submission payload. Please retry with a fresh submission.',
        409
      );
    }
    if (error.code === 'P0002' || msg.includes('ARTWORK_NOT_FOUND')) {
      // Because P0002 rolls back submit_public_inquiry's internal write, commit rate limit independently (NEW-01)
      await chargeInquiryRateLimit(deps.serviceClient, {
        ipRateLimitKey: deps.rateLimitKey,
        phoneRateLimitKey: null,
        rateLimitMax,
        rateLimitWindowSeconds,
      });
      throw new InquirySubmissionError(
        'ARTWORK_NOT_FOUND',
        'Referenced artwork is no longer available.',
        404
      );
    }
    if (
      error.code === '23514' ||
      error.code === '22P02' ||
      error.code === '23502' ||
      error.code === '22003'
    ) {
      await chargeInquiryRateLimit(deps.serviceClient, {
        ipRateLimitKey: deps.rateLimitKey,
        phoneRateLimitKey: null,
        rateLimitMax,
        rateLimitWindowSeconds,
      });
      throw new InquirySubmissionError(
        'INVALID_INQUIRY_DATA',
        'Submitted inquiry details failed database validation.',
        400
      );
    }
    throw new InquirySubmissionError(
      'INQUIRY_PERSISTENCE_FAILED',
      'Unable to record your inquiry at the moment. Please retry shortly.',
      500
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.id) {
    throw new InquirySubmissionError(
      'INQUIRY_PERSISTENCE_FAILED',
      'Inquiry persistence returned an empty response.',
      500
    );
  }

  return {
    id: row.id,
    inquiryNumber: row.inquiry_number,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deduplicated: Boolean(row.deduplicated),
  };
}
