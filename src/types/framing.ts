export type FrameStyle =
  | 'Canvas Floater'
  | 'Classic Gold'
  | 'Natural Oak'
  | 'Matte Black'
  | 'Walnut Gallery'
  | 'Ornate Heritage';

export type GrainPattern =
  | 'wood-oak'
  | 'wood-walnut'
  | 'metallic-gold'
  | 'matte-solid'
  | 'ornate-carved'
  | 'floater-timber';

export interface FrameMolding {
  id: string;
  sku: string;
  name: string;
  style: FrameStyle;
  borderWidthInches: number;
  depthInches: number;
  pricePerRunningFootINR: number;
  primaryColorHex: string;
  secondaryColorHex: string;
  grainPattern: GrainPattern;
  isFloater: boolean;
  compatibleWithCanvas: boolean;
  description?: string;
}

export type FrameCreateInput = Omit<FrameMolding, 'id'> & { id?: string };
export type FrameUpdateInput = Partial<Omit<FrameMolding, 'id'>>;

export type MatboardWidthInches = 0 | 1.5 | 2.5;

export type MatboardColorId = 'museum-white' | 'warm-cream' | 'charcoal';

export interface MatboardColorOption {
  id: MatboardColorId;
  label: string;
  hex: string;
  bevelHex: string;
}

export type GlazingOptionId = 'none' | 'clear-acrylic' | 'museum-glass';

export interface GlazingOption {
  id: GlazingOptionId;
  label: string;
  ratePerSqFtINR: number;
  description: string;
}

export interface FramingConfiguration {
  frameId: string | null; // null represents No Frame (Unframed)
  matboardWidth: MatboardWidthInches;
  matboardColor: MatboardColorId;
  glazingId: GlazingOptionId;
  selectedPrintSizeId?: string;
}

export interface PriceBreakdown {
  artworkBasePriceINR: number;
  perimeterFeet: number;
  billedPerimeterFeet: number;
  frameCostINR: number;
  matAreaSqFt: number;
  matCostINR: number;
  glazingAreaSqFt: number;
  glazingCostINR: number;
  outerWidthInches: number;
  outerHeightInches: number;
  framingSubtotalINR: number;
  totalPriceINR: number;
}
