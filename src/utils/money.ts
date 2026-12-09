import { RepositoryError } from '../repositories/errors';

export const PAISE_PER_INR = 100;

/**
 * Converts an INR amount (whole or 2-decimal rupees) into exact integer paise (1 INR = 100 paise).
 * Uses Math.round(amountINR * 100) to avoid binary floating-point drift.
 */
export function inrToPaise(amountINR: number): number {
  if (!Number.isFinite(amountINR)) {
    throw new RepositoryError('VALIDATION_ERROR', 'INR amount must be a finite number.');
  }
  return Math.round(amountINR * PAISE_PER_INR);
}

/**
 * Preserves unknown/unpriced NULL values while converting known INR amounts to paise.
 * Never silently coerces null/undefined into 0.
 */
export function nullableInrToPaise(amountINR: number | null | undefined): number | null {
  if (amountINR === null || amountINR === undefined) {
    return null;
  }
  return inrToPaise(amountINR);
}

/**
 * Converts integer paise back to INR with exact 2-decimal precision where needed.
 */
export function paiseToInr(amountPaise: number): number {
  if (!Number.isInteger(amountPaise)) {
    throw new RepositoryError('VALIDATION_ERROR', 'Paise amount must be an integer.');
  }
  return amountPaise / PAISE_PER_INR;
}

/**
 * Converts integer paise to whole-rupee INR matching the portfolio display convention.
 */
export function paiseToWholeInr(amountPaise: number): number {
  if (!Number.isInteger(amountPaise)) {
    throw new RepositoryError('VALIDATION_ERROR', 'Paise amount must be an integer.');
  }
  return Math.round(amountPaise / PAISE_PER_INR);
}

/**
 * Preserves unknown/unpriced NULL values when reading paise from backend storage.
 */
export function nullablePaiseToInr(amountPaise: number | null | undefined): number | null {
  if (amountPaise === null || amountPaise === undefined) {
    return null;
  }
  return paiseToInr(amountPaise);
}

const exactInrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const wholeInrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

/**
 * Formats integer paise in INR. Whole-rupee values omit `.00`; fractional paise preserve 2 decimals.
 */
export function formatPaiseINR(amountPaise: number): string {
  if (!Number.isInteger(amountPaise)) {
    throw new RepositoryError('VALIDATION_ERROR', 'Paise amount must be an integer.');
  }
  if (amountPaise % PAISE_PER_INR === 0) {
    return wholeInrFormatter.format(amountPaise / PAISE_PER_INR);
  }
  return exactInrFormatter.format(amountPaise / PAISE_PER_INR);
}
