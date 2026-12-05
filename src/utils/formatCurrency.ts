const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const inrNumberFormatter = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 0,
});

export function formatINR(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return inrFormatter.format(safeAmount);
}

export function formatINRNumber(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return inrNumberFormatter.format(safeAmount);
}

export function formatDimensions(widthInches: number, heightInches: number, depthInches?: number): string {
  const w = Number(widthInches.toFixed(2).replace(/\.?0+$/, ''));
  const h = Number(heightInches.toFixed(2).replace(/\.?0+$/, ''));
  if (depthInches && depthInches > 0) {
    const d = Number(depthInches.toFixed(2).replace(/\.?0+$/, ''));
    return `${w}" × ${h}" × ${d}"`;
  }
  return `${w}" × ${h}"`;
}
