import { Search, X } from 'lucide-react';
import type { ArtworkStatus } from '../../types/artwork';
import type { ArtworkSortOption } from '../../services/artworkService';

export type MediumFilter = 'All' | string;
export type AvailabilityFilter = 'All' | ArtworkStatus;

interface ArtworkFiltersProps {
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  selectedMedium: MediumFilter;
  mediums?: string[];
  selectedAvailability: AvailabilityFilter;
  selectedCategory?: string;
  categories?: string[];
  sortBy?: ArtworkSortOption;
  onSortChange?: (sort: ArtworkSortOption) => void;
  onMediumChange: (medium: MediumFilter) => void;
  onAvailabilityChange: (status: AvailabilityFilter) => void;
  onCategoryChange?: (category: string) => void;
  onClearAll?: () => void;
  hasActiveFilters?: boolean;
  hasProvisionalPrices?: boolean;
  totalCount: number;
}

const MEDIUM_LABEL_MAP: Record<string, string> = {
  'Acrylic on Canvas': 'Acrylic',
  'Oil on Canvas': 'Oil',
  'Mixed Media': 'Mixed Media',
  'Fine Art Print': 'Prints',
};

const AVAILABILITY_TABS: { value: AvailabilityFilter; label: string }[] = [
  { value: 'All', label: 'All' },
  { value: 'available', label: 'Available' },
  { value: 'sold', label: 'Sold' },
  { value: 'print_edition', label: 'Print Editions' },
];

const SORT_OPTIONS: { value: ArtworkSortOption; label: string }[] = [
  { value: 'curated', label: 'Curated / Featured' },
  { value: 'price-asc', label: 'Price (Est.): Low to High' },
  { value: 'price-desc', label: 'Price (Est.): High to Low' },
  { value: 'newest', label: 'Newest First' },
  { value: 'available-first', label: 'Available First' },
];

export function ArtworkFilters({
  searchQuery = '',
  onSearchChange,
  selectedMedium,
  mediums = [],
  selectedAvailability,
  selectedCategory = 'All',
  categories = [],
  sortBy = 'curated',
  onSortChange,
  onMediumChange,
  onAvailabilityChange,
  onCategoryChange,
  onClearAll,
  hasActiveFilters = false,
  hasProvisionalPrices = false,
  totalCount,
}: ArtworkFiltersProps) {
  const mediumTabs: { value: MediumFilter; label: string }[] = [
    { value: 'All', label: 'All Works' },
    ...mediums.map((m) => ({
      value: m,
      label: MEDIUM_LABEL_MAP[m] ?? m,
    })),
  ];

  return (
    <div className="space-y-4 border-y border-[#171717]/20 py-4">
      {/* Row 1: Medium Tabs + Availability + Count */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div
          className="swatch-scroll flex items-center gap-6 overflow-x-auto pb-1 lg:pb-0"
          role="tablist"
          aria-label="Filter by medium"
        >
          {mediumTabs.map((tab) => {
            const active = selectedMedium === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onMediumChange(tab.value)}
                className={`relative inline-flex shrink-0 items-center gap-2 py-1.5 font-mono text-[11px] tracking-[0.18em] uppercase transition-colors ${
                  active
                    ? 'font-medium text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#B94E35]'
                    : 'text-[#171717]/60 hover:text-[#171717]'
                }`}
              >
                {active && (
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#B94E35]" />
                )}
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div
            className="flex flex-wrap items-center gap-4"
            role="group"
            aria-label="Filter by availability"
          >
            {AVAILABILITY_TABS.map((tab) => {
              const active = selectedAvailability === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onAvailabilityChange(tab.value)}
                  className={`py-1 font-mono text-[11px] tracking-[0.15em] uppercase transition-colors ${
                    active
                      ? 'border-b-2 border-[#244FDC] font-medium text-[#171717]'
                      : 'text-[#171717]/60 hover:text-[#171717]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <span className="border-l border-[#171717]/20 pl-4 font-mono text-[11px] tracking-[0.14em] text-[#A7A19A] uppercase">
            {totalCount} {totalCount === 1 ? 'work' : 'works'}
          </span>
        </div>
      </div>

      {/* Row 2: Collections */}
      {categories.length > 0 && onCategoryChange && (
        <div
          className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#171717]/10 pt-3"
          role="group"
          aria-label="Filter by collection"
        >
          <span className="font-mono text-[10px] tracking-[0.2em] text-[#A7A19A] uppercase">
            Collections:
          </span>
          {['All', ...categories].map((category) => {
            const active = selectedCategory === category;
            return (
              <button
                key={category}
                type="button"
                aria-pressed={active}
                onClick={() => onCategoryChange(category)}
                className={`font-mono text-[10px] tracking-[0.16em] uppercase transition-colors ${
                  active
                    ? 'border-b border-[#171717] font-medium text-[#171717]'
                    : 'text-[#171717]/55 hover:text-[#171717]'
                }`}
              >
                {category === 'All' ? 'All Collections' : category}
              </button>
            );
          })}
        </div>
      )}

      {/* Row 3: Search, Sort, & Clear Active Filters */}
      {(onSearchChange || onSortChange) && (
        <div className="flex flex-col gap-3 border-t border-[#171717]/10 pt-3 sm:flex-row sm:items-center sm:justify-between">
          {onSearchChange && (
            <div className="relative min-w-0 flex-1 sm:max-w-sm">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-0 h-3.5 w-3.5 -translate-y-1/2 text-[#171717]/45"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search title, subject, medium..."
                aria-label="Search artworks"
                className="w-full min-w-0 border-b border-[#171717]/25 bg-transparent py-1.5 pr-7 pl-5 text-xs text-[#171717] placeholder:text-[#171717]/45 focus:border-[#171717] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-0 -translate-y-1/2 p-1 text-[#171717]/55 hover:text-[#B94E35]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4">
            {onSortChange && (
              <label className="inline-flex min-w-0 items-center gap-2 font-mono text-[10px] tracking-[0.16em] text-[#A7A19A] uppercase">
                <span>Sort:</span>
                <select
                  aria-label="Sort artworks"
                  value={sortBy}
                  onChange={(e) => onSortChange(e.target.value as ArtworkSortOption)}
                  className="max-w-full border-b border-[#171717]/25 bg-[#F4EBDD] py-1 font-mono text-[11px] tracking-[0.06em] text-[#171717] uppercase focus:border-[#171717] focus:outline-none"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {hasActiveFilters && onClearAll && (
              <button
                type="button"
                onClick={onClearAll}
                className="font-mono text-[10px] tracking-[0.16em] text-[#B94E35] uppercase underline underline-offset-4 hover:text-[#171717]"
              >
                Clear All Filters
              </button>
            )}
          </div>
        </div>
      )}

      {(sortBy === 'price-asc' || sortBy === 'price-desc') && hasProvisionalPrices && (
        <p className="font-mono text-[10px] tracking-[0.12em] text-[#77716A] uppercase">
          Note: Provisional artwork prices are studio estimates confirmed upon direct inquiry.
        </p>
      )}
    </div>
  );
}
