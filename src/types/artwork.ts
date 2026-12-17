export type ArtworkStatus = 'available' | 'sold' | 'print_edition';

export type ArtworkMedium =
  | 'Oil on Canvas'
  | 'Acrylic on Canvas'
  | 'Watercolor'
  | 'Mixed Media'
  | 'Fine Art Print';

export interface PrintSizeOption {
  id: string;
  label: string;
  widthInches: number;
  heightInches: number;
  priceINR: number;
}

export interface Artwork {
  id: string;
  title: string;
  slug: string;
  artistName: string;
  medium: ArtworkMedium;
  year: number;
  widthInches: number;
  heightInches: number;
  depthInches: number;
  basePriceINR: number;
  status: ArtworkStatus;
  isStretchedCanvas: boolean;
  imageUrl: string;
  thumbnailUrl?: string;
  primaryImageId?: string;
  primaryImageVersion?: number;
  description: string;
  provenance: string;
  printSizes?: PrintSizeOption[];
  featured?: boolean;
  category?: string;
  isProvisional?: boolean;
  isDemo?: boolean;
}

export type ArtworkCreateInput = Omit<Artwork, 'id'> & { id?: string };
export type ArtworkUpdateInput = Partial<Omit<Artwork, 'id'>> & {
  expectedImageVersion?: number;
  expectedImageDisplayPath?: string;
};
