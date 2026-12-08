import { Link, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { journalService } from '../services/journalService';

function formatDate(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function JournalDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { settings } = useArtistSettings();
  const entry = slug ? journalService.getBySlug(slug) : null;

  useDocumentMeta({
    title: entry ? `${entry.title} — ${settings.artistName}` : `Entry Not Found — ${settings.artistName}`,
    description: entry
      ? entry.excerpt
      : `Studio journal entry not found on ${settings.artistName}.`,
    canonicalPath: slug ? `/journal/${slug}` : '/journal',
    ogImage: entry?.coverImageUrl,
  });

  if (!entry) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-24 text-center sm:px-8">
        <p className="font-mono text-[10px] tracking-[0.24em] text-[#B94E35] uppercase">
          Studio Journal
        </p>
        <h1 className="font-serif mt-3 text-4xl font-light text-[#171717] sm:text-5xl">
          Journal Entry Not Found
        </h1>
        <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-[#171717]/75">
          This article may have been moved or is not currently published.
        </p>
        <Link
          to="/journal"
          className="mt-8 inline-flex items-center gap-2 border-b border-[#171717] pb-1 font-mono text-xs tracking-[0.18em] text-[#171717] uppercase hover:border-[#B94E35] hover:text-[#B94E35]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Studio Journal
        </Link>
      </div>
    );
  }

  const publishedLabel = formatDate(entry.publishedAt);
  const paragraphs = entry.content
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <article className="gallery-fade-in mx-auto max-w-[960px] px-5 py-12 sm:px-8 sm:py-20 lg:px-12">
      <div className="border-b border-[#171717]/15 pb-4">
        <Link
          to="/journal"
          className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.18em] text-[#171717]/70 uppercase transition-colors hover:text-[#B94E35]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Studio Journal
        </Link>
      </div>

      <header className="mt-8 space-y-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-[10px] tracking-[0.22em] text-[#244FDC] uppercase">
          <span>{settings.displayArtistName} · {settings.artistName}</span>
          {publishedLabel && <span className="text-[#A7A19A]">· {publishedLabel}</span>}
        </div>

        <h1 className="font-serif text-4xl leading-[1.08] font-light tracking-[-0.015em] text-[#171717] sm:text-6xl">
          {entry.title}
        </h1>

        <p className="font-serif text-xl leading-[1.55] font-light text-[#171717]/80 sm:text-2xl">
          {entry.excerpt}
        </p>

        {entry.tags && entry.tags.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {entry.tags.map((tag) => (
              <span
                key={tag}
                className="border border-[#171717]/20 px-2.5 py-1 font-mono text-[10px] tracking-[0.14em] text-[#171717]/75 uppercase"
              >
                {tag}
              </span>
            ))}
          </div>
        )}
      </header>

      {entry.coverImageUrl && (
        <div className="mt-10 bg-[#E8DFD0] p-6 sm:p-10">
          <div className="flex items-center justify-center">
            <img
              src={entry.coverImageUrl}
              alt={entry.title}
              className="h-auto max-h-[560px] w-auto max-w-full object-contain shadow-[0_20px_50px_rgba(23,23,23,0.16)]"
            />
          </div>
        </div>
      )}

      <div className="mt-10 space-y-6 border-t border-[#171717]/20 pt-8 text-base leading-[1.9] text-[#171717]">
        {paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>

      <footer className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-[#171717] pt-6">
        <Link
          to="/journal"
          className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.18em] text-[#171717] uppercase transition-colors hover:text-[#B94E35]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          All Journal Entries
        </Link>
        <Link
          to="/#collection"
          className="font-mono text-[11px] tracking-[0.18em] text-[#244FDC] uppercase underline underline-offset-4 hover:text-[#B94E35]"
        >
          Explore Exhibition Archive →
        </Link>
      </footer>
    </article>
  );
}
