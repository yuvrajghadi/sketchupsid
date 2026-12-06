import type { ArtworkMedium, ArtworkStatus } from '../../types/artwork';

export type MediumFilter = 'All' | ArtworkMedium;
export type AvailabilityFilter = 'All' | ArtworkStatus;

interface ArtworkFiltersProps {
  selectedMedium: MediumFilter;
  selectedAvailability: AvailabilityFilter;
  selectedCategory?: string;
  categories?: string[];
  onMediumChange: (medium: MediumFilter) => void;
  onAvailabilityChange: (status: AvailabilityFilter) => void;
  onCategoryChange?: (category: string) => void;
  totalCount: number;
}

const MEDIUM_TABS: { value: MediumFilter; label: string }[] = [
  { value: 'All', label: 'All Works' },
  { value: 'Oil on Canvas', label: 'Oil' },
  { value: 'Acrylic on Canvas', label: 'Acrylic' },
  { value: 'Watercolor', label: 'Watercolor' },
  { value: 'Mixed Media', label: 'Mixed Media' },
  { value: 'Fine Art Print', label: 'Prints' },
];

const AVAILABILITY_TABS: { value: AvailabilityFilter; label: string }[] = [
  { value: 'All', label: 'All' },
  { value: 'available', label: 'Available' },
  { value: 'sold', label: 'Sold' },
  { value: 'print_edition', label: 'Print Editions' },
];

export function ArtworkFilters({
  selectedMedium,
  selectedAvailability,
  selectedCategory = 'All',
  categories = [],
  onMediumChange,
  onAvailabilityChange,
  onCategoryChange,
  totalCount,
}: ArtworkFiltersProps) {
  return (
    <div className="border-y border-[#171717]/20 py-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div
          className="swatch-scroll flex items-center gap-6 overflow-x-auto pb-1 lg:pb-0"
          role="tablist"
          aria-label="Filter by medium"
        >
          {MEDIUM_TABS.map((tab) => {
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
                    ? 'font-medium text-[#171717] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#E34832]'
                    : 'text-[#171717]/60 hover:text-[#171717]'
                }`}
              >
                {active && (
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#E34832]" />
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

      {categories.length > 0 && onCategoryChange && (
        <div
          className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#171717]/10 pt-3"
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
    </div>
  );
}
