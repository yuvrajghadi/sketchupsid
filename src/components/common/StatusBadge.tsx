import type { ArtworkStatus } from '../../types/artwork';

interface StatusBadgeProps {
  status: ArtworkStatus;
  className?: string;
}

const STATUS_CONFIG: Record<ArtworkStatus, { label: string; style: string }> = {
  available: {
    label: 'Available Original',
    style: 'border-[#B08D57]/40 bg-[#FAF9F6] text-[#18181B]',
  },
  sold: {
    label: 'Sold · Private Collection',
    style: 'border-[#D5CEC2] bg-[#F3EFE8] text-[#77716A]',
  },
  print_edition: {
    label: 'Archival Print Edition',
    style: 'border-[#18181B]/25 bg-[#18181B] text-[#FAF9F6]',
  },
};

export function StatusBadge({ status, className = '' }: StatusBadgeProps) {
  const cfg = STATUS_CONFIG[status];
  return (
    <span
      className={`inline-flex items-center border px-2.5 py-1 text-[11px] font-medium tracking-[0.12em] uppercase ${cfg.style} ${className}`}
    >
      {cfg.label}
    </span>
  );
}
