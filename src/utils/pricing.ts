import type {
  FrameMolding,
  GlazingOption,
  GlazingOptionId,
  MatboardColorId,
  MatboardColorOption,
  MatboardWidthInches,
  PriceBreakdown,
} from '../types/framing';

export const MATBOARD_RATE_PER_SQFT_INR = 120;

export const MATBOARD_WIDTH_OPTIONS: { value: MatboardWidthInches; label: string }[] = [
  { value: 0, label: 'No Mat' },
  { value: 1.5, label: '1.5 in Mat' },
  { value: 2.5, label: '2.5 in Mat' },
];

export const MATBOARD_COLOR_OPTIONS: MatboardColorOption[] = [
  {
    id: 'museum-white',
    label: 'Museum White',
    hex: '#F8F6F0',
    bevelHex: '#E9E4D8',
  },
  {
    id: 'warm-cream',
    label: 'Warm Cream',
    hex: '#EFE9DC',
    bevelHex: '#DDD4C2',
  },
  {
    id: 'charcoal',
    label: 'Charcoal',
    hex: '#2C2C30',
    bevelHex: '#1B1B1E',
  },
];

export const GLAZING_OPTIONS: GlazingOption[] = [
  {
    id: 'none',
    label: 'Open Canvas / No Glass',
    ratePerSqFtINR: 0,
    description: 'Allows unobstructed impasto texture and brushwork inspection.',
  },
  {
    id: 'clear-acrylic',
    label: 'Clear Acrylic',
    ratePerSqFtINR: 150,
    description: 'Shatter-resistant archival UV-filtering optical acrylic.',
  },
  {
    id: 'museum-glass',
    label: 'Museum Anti-Reflective Glass',
    ratePerSqFtINR: 320,
    description: '99% UV protection with virtually invisible anti-reflective coating.',
  },
];

export function getMatboardColor(colorId: MatboardColorId): MatboardColorOption {
  return MATBOARD_COLOR_OPTIONS.find((c) => c.id === colorId) ?? MATBOARD_COLOR_OPTIONS[0];
}

export function getGlazingOption(glazingId: GlazingOptionId): GlazingOption {
  return GLAZING_OPTIONS.find((g) => g.id === glazingId) ?? GLAZING_OPTIONS[0];
}

export interface CalculatePricingInput {
  artworkBasePriceINR: number;
  artWidthInches: number;
  artHeightInches: number;
  frame: FrameMolding | null;
  matboardWidthInches: MatboardWidthInches;
  glazingId: GlazingOptionId;
}

/**
 * Deterministic quotation calculator for artwork + custom framing.
 *
 * Perimeter (ft) = 2 * (ArtWidth + ArtHeight + 4 * MatWidth + 4 * FrameBorderWidth) / 12
 * Frame Cost = Ceiling(Perimeter) * Price per Running Foot
 * Mat Area (sq ft) = (Outer Artwork Width * Outer Artwork Height - ArtWidth * ArtHeight) / 144
 * Mat Cost = Mat Area * 120 (only when mat > 0 and non-floater frame)
 * Glazing Area (sq ft) = (Outer Artwork Width * Outer Artwork Height) / 144
 * Glazing Cost = Glazing Area * Glazing Rate
 */
export function calculateFramingQuotation(input: CalculatePricingInput): PriceBreakdown {
  const safeBasePrice = Math.max(0, Math.round(input.artworkBasePriceINR || 0));
  const artW = Math.max(0, input.artWidthInches || 0);
  const artH = Math.max(0, input.artHeightInches || 0);
  const frame = input.frame;

  const isFramed = frame !== null;
  const isFloater = Boolean(frame?.isFloater);

  // Matboard applies only to non-floater frames.
  const effectiveMatWidth = isFramed && !isFloater ? Math.max(0, input.matboardWidthInches) : 0;
  const frameBorderWidth = isFramed ? Math.max(0, frame.borderWidthInches) : 0;

  // Outer Artwork Dimensions (artwork + matboard, inside the frame rabbet)
  const mattedWidth = artW + 2 * effectiveMatWidth;
  const mattedHeight = artH + 2 * effectiveMatWidth;

  // Outer Framed Dimensions
  const outerWidthInches = Number((mattedWidth + 2 * frameBorderWidth).toFixed(2));
  const outerHeightInches = Number((mattedHeight + 2 * frameBorderWidth).toFixed(2));

  // Frame perimeter & cost
  const perimeterFeet = isFramed
    ? Math.max(0, (2 * (artW + artH + 4 * effectiveMatWidth + 4 * frameBorderWidth)) / 12)
    : 0;
  const billedPerimeterFeet = isFramed ? Math.ceil(perimeterFeet) : 0;
  const frameCostINR = isFramed
    ? Math.max(0, Math.round(billedPerimeterFeet * Math.max(0, frame.pricePerRunningFootINR)))
    : 0;

  // Matboard area & cost
  const matAreaSqFt =
    effectiveMatWidth > 0
      ? Math.max(0, (mattedWidth * mattedHeight - artW * artH) / 144)
      : 0;
  const matCostINR =
    effectiveMatWidth > 0 ? Math.max(0, Math.round(matAreaSqFt * MATBOARD_RATE_PER_SQFT_INR)) : 0;

  // Glazing area & cost (only applicable when framed)
  const glazingOption = getGlazingOption(input.glazingId);
  const glazingAreaSqFt =
    isFramed && glazingOption.ratePerSqFtINR > 0
      ? Math.max(0, (mattedWidth * mattedHeight) / 144)
      : 0;
  const glazingCostINR =
    isFramed && glazingOption.ratePerSqFtINR > 0
      ? Math.max(0, Math.round(glazingAreaSqFt * glazingOption.ratePerSqFtINR))
      : 0;

  const framingSubtotalINR = Math.max(0, frameCostINR + matCostINR + glazingCostINR);
  const totalPriceINR = Math.max(0, Math.round(safeBasePrice + framingSubtotalINR));

  return {
    artworkBasePriceINR: safeBasePrice,
    perimeterFeet: Number(perimeterFeet.toFixed(2)),
    billedPerimeterFeet,
    frameCostINR,
    matAreaSqFt: Number(matAreaSqFt.toFixed(2)),
    matCostINR,
    glazingAreaSqFt: Number(glazingAreaSqFt.toFixed(2)),
    glazingCostINR,
    outerWidthInches,
    outerHeightInches,
    framingSubtotalINR,
    totalPriceINR,
  };
}
