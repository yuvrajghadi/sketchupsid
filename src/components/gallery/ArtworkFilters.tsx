import type { ArtworkMedium, ArtworkStatus } from '../../types/artwork';

export type MediumFilter = 'All' | ArtworkMedium;
export type AvailabilityFilter = 'All' | ArtworkStatus;

interface ArtworkFiltersProps {
  selectedMedium: MediumFilter;
  selectedAvailability: AvailabilityFilter;
  onMediumChange: (medium: MediumFilter) => void;
  onAvailabilityChange: (status: AvailabilityFilter) => void;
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
  onMediumChange,
  onAvailabilityChange,
  totalCount,
}: ArtworkFiltersProps) {
  return (
    <div className="border-y border-[#E7E3DC] py-4">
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
                className={`relative shrink-0 py-1.5 text-[11px] tracking-[0.2em] uppercase transition-colors ${
                  active
                    ? 'font-medium text-[#18181B] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#B08D57]'
                    : 'text-[#77716A] hover:text-[#18181B]'
                }`}
              >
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
                  className={`py-1 text-[11px] tracking-[0.16em] uppercase transition-colors ${
                    active
                      ? 'border-b border-[#18181B] font-medium text-[#18181B]'
                      : 'text-[#77716A] hover:text-[#18181B]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <span className="border-l border-[#E7E3DC] pl-4 text-[11px] tracking-[0.12em] text-[#77716A] uppercase">
            {totalCount} {totalCount === 1 ? 'work' : 'works'}
          </span>
        </div>
      </div>
    </div>
  );
}
