import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { getRepositoryProvider } from '../repositories';
import type { JournalEntry } from '../types/journal';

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

export function JournalPage() {
  const { settings } = useArtistSettings();
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);

  const loadEntries = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const provider = getRepositoryProvider();
      const loaded = await provider.journal.listPublished();
      if (requestId !== requestIdRef.current) return;
      setEntries(loaded.filter((entry) => entry.status === 'published'));
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      const msg =
        err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
          ? err.message
          : 'Unable to load studio journal entries.';
      setError(msg);
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadEntries();
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadEntries]);

  useDocumentMeta({
    title: `Studio Journal — ${settings.artistName}`,
    description: `Reflections and studio notes from ${settings.displayArtistName} (${settings.artistName}), ${settings.location}.`,
    canonicalPath: '/journal',
  });

  return (
    <div className="gallery-fade-in mx-auto max-w-[1400px] px-5 py-14 sm:px-8 sm:py-20 lg:px-12">
      <div className="grid gap-6 border-b border-[#171717] pb-10 md:grid-cols-12 md:items-end">
        <div className="md:col-span-7">
          <p className="font-mono text-[10px] tracking-[0.26em] text-[#244FDC] uppercase">
            {settings.artistName} · Studio Journal
          </p>
          <h1 className="font-serif mt-3 text-4xl font-light tracking-[-0.015em] text-[#171717] sm:text-6xl">
            Notes &amp; Reflections
          </h1>
        </div>
        <div className="md:col-span-5">
          <p className="text-sm leading-relaxed text-[#171717]/75">
            Personal notes and reflections shared by {settings.displayArtistName} from{' '}
            {settings.location}.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="py-20 text-center">
          <p className="font-mono text-xs tracking-[0.2em] text-[#171717]/70 uppercase">
            Loading Studio Journal…
          </p>
        </div>
      ) : error ? (
        <div className="py-20 text-center" role="alert">
          <p className="font-serif text-3xl font-light text-[#171717]">
            Unable to load journal entries.
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm text-[#171717]/75">{error}</p>
          <button
            type="button"
            onClick={() => void loadEntries()}
            className="mt-6 border border-[#171717] bg-[#171717] px-6 py-3 font-mono text-[11px] tracking-[0.2em] text-[#F4EBDD] uppercase hover:bg-[#B94E35] hover:border-[#B94E35]"
          >
            Retry Loading Journal
          </button>
        </div>
      ) : entries.length === 0 ? (
        <div className="py-20 text-center">
          <p className="font-serif text-3xl font-light text-[#171717]">
            No journal entries have been published yet.
          </p>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#171717]/70">
            Explore the artwork collection or read more about {settings.displayArtistName} in the
            meantime.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-6">
            <Link
              to="/#collection"
              className="inline-flex items-center gap-2 bg-[#171717] px-6 py-3 font-mono text-[11px] tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35]"
            >
              Explore Gallery
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              to="/about"
              className="border-b border-[#171717]/35 pb-1 font-mono text-[11px] tracking-[0.2em] text-[#171717] uppercase transition-colors hover:border-[#244FDC] hover:text-[#244FDC]"
            >
              About {settings.displayArtistName}
            </Link>
          </div>
        </div>
      ) : (
        <div className="mt-12 grid gap-12 md:grid-cols-2 lg:grid-cols-3">
          {entries.map((entry, idx) => {
            const publishedLabel = formatDate(entry.publishedAt);
            return (
              <article
                key={entry.id}
                className="group flex flex-col justify-between border-b border-[#171717]/15 pb-8"
              >
                <div>
                  {entry.coverImageUrl && (
                    <Link
                      to={`/journal/${entry.slug}`}
                      className="mb-5 block overflow-hidden bg-[#E8DFD0] p-5 transition-colors duration-300 group-hover:bg-[#E1D6C4]"
                    >
                      <div className="flex items-center justify-center">
                        <img
                          src={entry.coverImageUrl}
                          alt={entry.title}
                          loading="lazy"
                          className="h-auto max-h-72 w-auto max-w-full object-contain shadow-[0_16px_36px_rgba(23,23,23,0.14)]"
                        />
                      </div>
                    </Link>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tracking-[0.18em] text-[#A7A19A] uppercase">
                    <span>Entry {String(idx + 1).padStart(2, '0')}</span>
                    {publishedLabel && <span>{publishedLabel}</span>}
                  </div>

                  <h2 className="font-serif mt-3 text-3xl leading-[1.15] font-light text-[#171717]">
                    <Link
                      to={`/journal/${entry.slug}`}
                      className="transition-colors hover:text-[#244FDC]"
                    >
                      {entry.title}
                    </Link>
                  </h2>

                  <p className="mt-3 text-sm leading-[1.8] text-[#171717]/80">{entry.excerpt}</p>

                  {entry.tags && entry.tags.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {entry.tags.map((tag) => (
                        <span
                          key={tag}
                          className="border border-[#171717]/20 px-2 py-0.5 font-mono text-[10px] tracking-[0.12em] text-[#171717]/70 uppercase"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-6">
                  <Link
                    to={`/journal/${entry.slug}`}
                    className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.18em] text-[#171717] uppercase underline decoration-[#B94E35] decoration-2 underline-offset-4 transition-colors hover:text-[#B94E35]"
                  >
                    Read Entry
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
