import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, MessageCircle } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { getRepositoryProvider } from '../repositories';
import { isRepositoryError } from '../repositories/errors';
import { buildWhatsAppUrl } from '../services/leadService';
import type { Artwork } from '../types/artwork';
import { calculateFramingQuotation } from '../utils/pricing';
import { formatDimensions } from '../utils/formatCurrency';
import { InquiryIdempotencyTracker } from '../utils/idempotency';

function parseRequestedDimensions(raw: string): { width?: number; height?: number } {
  const match = raw.match(/(\d+(?:\.\d+)?)\s*[^\d.]+\s*(\d+(?:\.\d+)?)/);
  if (!match) return {};
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {};
  }
  return { width, height };
}

export function CommissionPage() {
  const { settings } = useArtistSettings();
  useDocumentMeta({
    title: `Commissions — ${settings.artistName}`,
    description: 'Request a bespoke painting commission tailored to your interior dimensions and palette.',
    canonicalPath: '/commission',
  });

  const [artworks, setArtworks] = useState<Artwork[]>([]);

  useEffect(() => {
    let cancelled = false;
    try {
      const provider = getRepositoryProvider();
      void provider.artworks
        .getAll()
        .then((items) => {
          if (!cancelled) {
            setArtworks(items);
          }
        })
        .catch(() => {
          // Optional medium suggestions remain gracefully empty if catalog fetch fails
        });
    } catch {
      // Ignored — form submission reports any provider config error explicitly
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const catalogMediums = useMemo(() => {
    const distinct = new Set<string>();
    for (const art of artworks) {
      if (art.medium?.trim()) distinct.add(art.medium.trim());
    }
    return Array.from(distinct);
  }, [artworks]);

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [preferredMedium, setPreferredMedium] = useState('To Be Discussed');
  const [dimensions, setDimensions] = useState('16" × 20"');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedUrl, setSubmittedUrl] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [whatsappMissing, setWhatsappMissing] = useState(false);
  const idempotencyTrackerRef = useRef<InquiryIdempotencyTracker>(
    new InquiryIdempotencyTracker('comm')
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!customerName.trim()) {
      setError('Please enter your name.');
      return;
    }
    const phoneDigits = phone.replace(/[^\d]/g, '');
    if (phoneDigits.length < 7) {
      setError('Please enter a valid phone or WhatsApp number (at least 7 digits).');
      return;
    }
    if (phoneDigits.length > 15) {
      setError('Please enter a valid phone or WhatsApp number (no more than 15 digits).');
      return;
    }
    setError('');
    setIsSubmitting(true);

    const zeroBreakdown = calculateFramingQuotation({
      artworkBasePriceINR: 0,
      artWidthInches: 36,
      artHeightInches: 24,
      frame: null,
      matboardWidthInches: 0,
      glazingId: 'none',
    });

    const parsedDims = parseRequestedDimensions(dimensions);
    const commissionPayload = {
      customerName: customerName.trim(),
      phone: phone.trim(),
      email: email.trim(),
      notes: `Medium: ${preferredMedium} | Desired Size: ${dimensions}\n${notes.trim()}`,
      inquiryType: 'commission_or_print' as const,
      artworkId: 'commission-custom',
      artworkTitle: `Bespoke Commission (${preferredMedium})`,
      artworkDimensions: dimensions || formatDimensions(36, 24),
      mediumRequest: preferredMedium.trim() || undefined,
      requestedWidth: parsedDims.width,
      requestedHeight: parsedDims.height,
      selectedFrameSKU: 'UNFRAMED',
      selectedFrameName: 'To Be Discussed',
      matboardWidth: 0,
      matboardColor: 'None',
      glazing: 'To Be Discussed',
      priceBreakdown: zeroBreakdown,
      totalPriceINR: 0,
    };
    const payloadFingerprint = JSON.stringify(commissionPayload);
    const idempotencyKey = idempotencyTrackerRef.current.prepareKeyForPayload(payloadFingerprint);

    try {
      const provider = getRepositoryProvider();
      const lead = await provider.inquiries.create({
        ...commissionPayload,
        idempotencyKey,
      });

      setSubmittedId(lead.inquiryNumber || lead.id);
      idempotencyTrackerRef.current.reset();
      const waUrl = buildWhatsAppUrl(settings.whatsappNumber, lead);
      if (waUrl) {
        setSubmittedUrl(waUrl);
        setWhatsappMissing(false);
        if (typeof window !== 'undefined' && typeof window.open === 'function') {
          window.open(waUrl, '_blank', 'noopener,noreferrer');
        }
      } else {
        setSubmittedUrl(null);
        setWhatsappMissing(true);
      }
    } catch (err) {
      if (isRepositoryError(err) && (err.code === 'CONFLICT' || err.status === 409)) {
        idempotencyTrackerRef.current.markConflict(payloadFingerprint);
      }
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to submit your commission brief. Please retry.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="gallery-fade-in mx-auto max-w-[1200px] px-5 py-14 sm:px-8 sm:py-20 lg:px-12">
      <div className="grid gap-14 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5">
          <p className="font-mono text-[10px] tracking-[0.26em] text-[#B94E35] uppercase">
            Bespoke Studio Works
          </p>
          <h1 className="font-serif mt-3 text-4xl leading-[1.06] font-light text-[#171717] sm:text-6xl">
            Private Commissions
          </h1>
          <p className="font-hand mt-2 text-2xl text-[#244FDC]">
            collaborative works tailored to a room &amp; light
          </p>
          <p className="mt-5 text-sm leading-[1.85] text-[#171717]/75">
            Share your preferred dimensions, architectural setting, and tonal direction. Every
            commission brief is recorded directly for the artist and can be continued seamlessly
            over WhatsApp.
          </p>

          <div className="mt-8 space-y-4 border-t border-[#171717]/20 pt-6 text-xs text-[#171717]/70">
            <div>
              <span className="font-mono tracking-[0.18em] text-[#171717] uppercase">
                Studio Dialogue
              </span>
              <p className="mt-1.5 leading-relaxed">
                Initial study &amp; palette dialogue → Canvas sizing confirmation → Progress studio
                photographs → Unframed or custom-framed delivery.
              </p>
            </div>
          </div>
        </div>

        <div className="border-t border-[#171717]/20 pt-8 lg:col-span-7 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-12">
          {submittedId ? (
            <div className="space-y-5">
              <div className="flex items-center gap-2.5 text-[#171717]">
                <CheckCircle2 className="h-5 w-5 text-[#244FDC]" />
                <h2 className="font-serif text-3xl font-light">Commission Brief Recorded</h2>
              </div>
              <p className="font-mono text-sm text-[#171717]/70">
                Reference ID: <span className="text-[#171717]">{submittedId}</span>
              </p>
              {submittedUrl && (
                <a
                  href={submittedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 bg-[#171717] px-6 py-3.5 font-mono text-[11px] font-medium tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35]"
                >
                  <MessageCircle className="h-4 w-4" />
                  Open WhatsApp Conversation
                </a>
              )}
              {whatsappMissing && (
                <div className="border-l-2 border-[#E9C943] bg-[#E8DFD0] p-4 text-xs text-[#171717]">
                  Your commission brief has been recorded (Reference ID: {submittedId}).
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setSubmittedId(null);
                  setSubmittedUrl(null);
                  setWhatsappMissing(false);
                  setError('');
                  setCustomerName('');
                  setPhone('');
                  setEmail('');
                  setNotes('');
                  idempotencyTrackerRef.current.reset();
                }}
                className="block font-mono text-[11px] tracking-[0.16em] text-[#171717]/70 uppercase underline underline-offset-4 hover:text-[#B94E35]"
              >
                Submit another brief
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              {error && (
                <p
                  role="alert"
                  className="border-l-2 border-[#B94E35] bg-white px-3.5 py-2 text-xs text-[#B94E35]"
                >
                  {error}
                </p>
              )}
              <div className="grid gap-6 sm:grid-cols-2">
                <div>
                  <label className="block font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="mt-2 w-full border-b border-[#171717]/30 bg-transparent py-2.5 text-sm text-[#171717] focus:border-[#B94E35] focus:outline-none"
                    placeholder="Your name"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                    Phone / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-2 w-full border-b border-[#171717]/30 bg-transparent py-2.5 text-sm text-[#171717] focus:border-[#B94E35] focus:outline-none"
                    placeholder="+91 ..."
                  />
                </div>
              </div>

              <div className="grid gap-6 sm:grid-cols-3">
                <div>
                  <label className="block font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                    Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-2 w-full border-b border-[#171717]/30 bg-transparent py-2.5 text-sm text-[#171717] focus:border-[#244FDC] focus:outline-none"
                    placeholder="collector@domain.com"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                    Preferred Medium
                  </label>
                  <input
                    type="text"
                    list="commission-medium-options"
                    value={preferredMedium}
                    onChange={(e) => setPreferredMedium(e.target.value)}
                    placeholder="Choose or enter medium"
                    className="mt-2 w-full border-b border-[#171717]/30 bg-transparent py-2.5 text-sm text-[#171717] focus:border-[#244FDC] focus:outline-none"
                  />
                  <datalist id="commission-medium-options">
                    <option value="To Be Discussed" />
                    {catalogMediums.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                    Dimensions
                  </label>
                  <input
                    type="text"
                    value={dimensions}
                    onChange={(e) => setDimensions(e.target.value)}
                    className="mt-2 w-full border-b border-[#171717]/30 bg-transparent py-2.5 text-sm text-[#171717] focus:border-[#244FDC] focus:outline-none"
                    placeholder='e.g. 48" × 36"'
                  />
                </div>
              </div>

              <div>
                <label className="block font-mono text-[10px] tracking-[0.2em] text-[#171717]/70 uppercase">
                  Vision, Palette &amp; Space Notes
                </label>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-2 w-full border border-[#171717]/20 bg-white/85 px-4 py-3 text-sm text-[#171717] focus:border-[#171717] focus:outline-none"
                  placeholder="Describe your space, natural lighting, reference works from the archive, or framing preference..."
                />
              </div>

              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2.5 bg-[#171717] px-7 py-4 font-mono text-[11px] font-medium tracking-[0.2em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35] disabled:cursor-not-allowed disabled:opacity-60"
              >
                <MessageCircle className="h-4 w-4" />
                {isSubmitting ? 'Saving Brief...' : 'Save & Continue on WhatsApp'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
