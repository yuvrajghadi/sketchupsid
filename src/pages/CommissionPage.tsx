import { useState, type FormEvent } from 'react';
import { CheckCircle2, MessageCircle } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { buildWhatsAppUrl, leadService } from '../services/leadService';
import { calculateFramingQuotation } from '../utils/pricing';
import { formatDimensions } from '../utils/formatCurrency';

export function CommissionPage() {
  const { settings } = useArtistSettings();
  useDocumentMeta({
    title: `Commissions — ${settings.artistName}`,
    description: 'Request a bespoke painting commission tailored to your interior dimensions and palette.',
    canonicalPath: '/commission',
  });

  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [preferredMedium, setPreferredMedium] = useState('Oil on Canvas');
  const [dimensions, setDimensions] = useState('36" × 24"');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [submittedUrl, setSubmittedUrl] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const [whatsappMissing, setWhatsappMissing] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !phone.trim()) {
      setError('Please enter your name and phone number.');
      return;
    }
    setError('');

    const zeroBreakdown = calculateFramingQuotation({
      artworkBasePriceINR: 0,
      artWidthInches: 36,
      artHeightInches: 24,
      frame: null,
      matboardWidthInches: 0,
      glazingId: 'none',
    });

    const lead = leadService.submitInquiry({
      customerName: customerName.trim(),
      phone: phone.trim(),
      email: email.trim(),
      notes: `Medium: ${preferredMedium} | Desired Size: ${dimensions}\n${notes.trim()}`,
      inquiryType: 'commission_or_print',
      artworkId: 'commission-custom',
      artworkTitle: `Bespoke Commission (${preferredMedium})`,
      artworkDimensions: dimensions || formatDimensions(36, 24),
      selectedFrameSKU: 'UNFRAMED',
      selectedFrameName: 'To Be Discussed',
      matboardWidth: 0,
      matboardColor: 'None',
      glazing: 'To Be Discussed',
      priceBreakdown: zeroBreakdown,
      totalPriceINR: 0,
    });

    setSubmittedId(lead.id);
    const waUrl = buildWhatsAppUrl(settings.whatsappNumber, lead);
    if (waUrl) {
      setSubmittedUrl(waUrl);
      setWhatsappMissing(false);
      window.open(waUrl, '_blank', 'noopener,noreferrer');
    } else {
      setSubmittedUrl(null);
      setWhatsappMissing(true);
    }
  };

  return (
    <div className="gallery-fade-in mx-auto max-w-[1160px] px-5 py-14 sm:px-8 sm:py-20 lg:px-12">
      <div className="grid gap-14 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5">
          <p className="text-[10px] tracking-[0.26em] text-[#B08D57] uppercase">
            Bespoke Studio Works
          </p>
          <h1 className="font-display mt-3 text-4xl leading-[1.1] font-light text-[#18181B] sm:text-5xl">
            Private Commissions
          </h1>
          <p className="mt-5 text-sm leading-[1.85] text-[#77716A]">
            Share your preferred dimensions, architectural setting, and tonal direction. Every
            commission brief is recorded directly for the artist and can be continued seamlessly
            over WhatsApp.
          </p>

          <div className="mt-8 space-y-4 border-t border-[#E7E3DC] pt-6 text-xs text-[#77716A]">
            <div>
              <span className="tracking-[0.18em] text-[#18181B] uppercase">Process</span>
              <p className="mt-1 leading-relaxed">
                Initial study &amp; palette dialogue → Canvas sizing confirmation → Progress studio
                photographs → Unframed or custom-framed delivery.
              </p>
            </div>
          </div>
        </div>

        <div className="border-t border-[#E7E3DC] pt-8 lg:col-span-7 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-12">
          {submittedId ? (
            <div className="space-y-5">
              <div className="flex items-center gap-2.5 text-[#18181B]">
                <CheckCircle2 className="h-5 w-5 text-[#B08D57]" />
                <h2 className="font-display text-3xl font-light">Commission Brief Recorded</h2>
              </div>
              <p className="text-sm text-[#77716A]">
                Reference ID: <span className="font-mono text-[#18181B]">{submittedId}</span>
              </p>
              {submittedUrl && (
                <a
                  href={submittedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 bg-[#18181B] px-6 py-3.5 text-[11px] font-medium tracking-[0.2em] text-[#FAF9F6] uppercase transition-colors hover:bg-[#B08D57]"
                >
                  <MessageCircle className="h-4 w-4" />
                  Open WhatsApp Conversation
                </a>
              )}
              {whatsappMissing && (
                <div className="border-l-2 border-[#B08D57] bg-[#F3EFE7] p-4 text-xs text-[#77716A]">
                  Studio WhatsApp number is not yet configured in Admin Settings. Your inquiry has
                  still been saved in the Studio Archive Admin leads log.
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setSubmittedId(null);
                  setCustomerName('');
                  setPhone('');
                  setEmail('');
                  setNotes('');
                }}
                className="block text-[11px] tracking-[0.16em] text-[#77716A] uppercase underline underline-offset-4 hover:text-[#18181B]"
              >
                Submit another brief
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              {error && (
                <p className="border-l-2 border-red-600 bg-red-50 px-3.5 py-2 text-xs text-red-700">
                  {error}
                </p>
              )}
              <div className="grid gap-6 sm:grid-cols-2">
                <div>
                  <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="mt-2 w-full border-b border-[#D5CEC2] bg-transparent py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
                    placeholder="Your name"
                  />
                </div>
                <div>
                  <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                    Phone / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-2 w-full border-b border-[#D5CEC2] bg-transparent py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
                    placeholder="+91 ..."
                  />
                </div>
              </div>

              <div className="grid gap-6 sm:grid-cols-3">
                <div>
                  <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                    Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-2 w-full border-b border-[#D5CEC2] bg-transparent py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
                    placeholder="collector@domain.com"
                  />
                </div>
                <div>
                  <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                    Preferred Medium
                  </label>
                  <select
                    value={preferredMedium}
                    onChange={(e) => setPreferredMedium(e.target.value)}
                    className="mt-2 w-full border-b border-[#D5CEC2] bg-transparent py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  >
                    <option>Oil on Canvas</option>
                    <option>Acrylic on Canvas</option>
                    <option>Watercolor</option>
                    <option>Mixed Media</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                    Dimensions
                  </label>
                  <input
                    type="text"
                    value={dimensions}
                    onChange={(e) => setDimensions(e.target.value)}
                    className="mt-2 w-full border-b border-[#D5CEC2] bg-transparent py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
                    placeholder='e.g. 48" × 36"'
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] tracking-[0.2em] text-[#77716A] uppercase">
                  Vision, Palette &amp; Space Notes
                </label>
                <textarea
                  rows={4}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-2 w-full border border-[#E7E3DC] bg-white px-4 py-3 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
                  placeholder="Describe your space, natural lighting, reference works from the archive, or framing preference..."
                />
              </div>

              <button
                type="submit"
                className="inline-flex items-center gap-2.5 bg-[#18181B] px-7 py-4 text-[11px] font-medium tracking-[0.2em] text-[#FAF9F6] uppercase transition-colors hover:bg-[#B08D57]"
              >
                <MessageCircle className="h-4 w-4" />
                Save &amp; Continue on WhatsApp
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
