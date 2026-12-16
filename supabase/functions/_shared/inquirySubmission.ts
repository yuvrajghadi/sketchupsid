// ============================================================================
// Sid's Artverse — Shared Public Inquiry Validation & Transactional Submission
// Web-standard TypeScript (compatible with Deno Edge Runtime & Vitest).
// Hardened in Phase 4.4C against spoofed proxy headers, idempotency conflicts,
// invalid-probe rate-limit evasion, and unbounded payloads.
// ============================================================================

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const IDEMPOTENCY_REGEX = /^[A-Za-z0-9._:-]{8,128}$/;
const IPV4_REGEX = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6_REGEX = /^[0-9a-fA-F:]{2,45}$/;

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

function isValidIpLiteral(candidate: string | null | undefined): candidate is string {
  if (!candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.includes(',') || trimmed.includes(' ')) return false;
  return IPV4_REGEX.test(trimmed) || (trimmed.includes(':') && IPV6_REGEX.test(trimmed));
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
 * Extracts a trusted client IP ONLY from edge-sanitized headers set by Supabase's
 * Cloudflare/API Gateway layer (`cf-connecting-ip`, falling back to `x-real-ip`).
 * Never trusts client-spoofable `x-forwarded-for` lists.
 * Returns null when no trusted proxy IP header is present.
 */
export async function deriveRateLimitBucketKey(req: Request): Promise<string | null> {
  const cfIp = req.headers.get('cf-connecting-ip');
  if (isValidIpLiteral(cfIp)) {
    return sha256Prefixed('ip', `inquiry-ip-v2:${cfIp.trim().toLowerCase()}`);
  }
  const realIp = req.headers.get('x-real-ip');
  if (isValidIpLiteral(realIp)) {
    return sha256Prefixed('ip', `inquiry-ip-v2:${realIp.trim().toLowerCase()}`);
  }
  return null;
}

export async function derivePhoneRateLimitBucketKey(rawPhone: string): Promise<string | null> {
  const digits = rawPhone.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return sha256Prefixed('phone', `inquiry-phone-v2:${digits}`);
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

function tryExtractPhoneFromRaw(rawPayload: unknown): string | null {
  if (rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)) {
    const rawPhone = (rawPayload as Record<string, unknown>).phone;
    if (typeof rawPhone === 'string') return rawPhone;
  }
  return null;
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
    const rawPhone = tryExtractPhoneFromRaw(rawPayload);
    const phoneBucket = rawPhone ? await derivePhoneRateLimitBucketKey(rawPhone) : null;
    await chargeInquiryRateLimit(deps.serviceClient, {
      ipRateLimitKey: deps.rateLimitKey,
      phoneRateLimitKey: phoneBucket,
      rateLimitMax,
      rateLimitWindowSeconds,
    });
    throw err;
  }

  const phoneRateLimitKey = await derivePhoneRateLimitBucketKey(validated.phone);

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
      throw new InquirySubmissionError(
        'ARTWORK_NOT_FOUND',
        'Referenced artwork is no longer available.',
        404
      );
    }
    if (error.code === '23514' || error.code === '22P02') {
      await chargeInquiryRateLimit(deps.serviceClient, {
        ipRateLimitKey: deps.rateLimitKey,
        phoneRateLimitKey,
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
