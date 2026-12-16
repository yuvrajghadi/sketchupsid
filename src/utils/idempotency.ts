export function generateInquiryIdempotencyKey(prefix = 'inq'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Tracks a single submission's idempotency key across transient retries while
 * rotating the key ONLY after a confirmed HTTP 409 conflict when the user
 * subsequently modifies the submission payload.
 */
export class InquiryIdempotencyTracker {
  private readonly prefix: string;
  private currentKey: string;
  private conflictedFingerprint: string | null = null;

  constructor(prefix = 'inq') {
    this.prefix = prefix;
    this.currentKey = generateInquiryIdempotencyKey(prefix);
  }

  prepareKeyForPayload(fingerprint: string): string {
    if (this.conflictedFingerprint !== null && fingerprint !== this.conflictedFingerprint) {
      this.currentKey = generateInquiryIdempotencyKey(this.prefix);
      this.conflictedFingerprint = null;
    }
    return this.currentKey;
  }

  markConflict(fingerprint: string): void {
    this.conflictedFingerprint = fingerprint;
  }

  reset(): void {
    this.currentKey = generateInquiryIdempotencyKey(this.prefix);
    this.conflictedFingerprint = null;
  }

  peekKey(): string {
    return this.currentKey;
  }
}
