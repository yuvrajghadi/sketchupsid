import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, MessageCircle, X } from 'lucide-react';
import type { Artwork } from '../../types/artwork';
import type { FrameMolding, PriceBreakdown } from '../../types/framing';
import type { CustomerLead } from '../../types/lead';
import { buildWhatsAppUrl, leadService } from '../../services/leadService';
import { formatDimensions, formatINR } from '../../utils/formatCurrency';

interface InquiryModalProps {
  isOpen: boolean;
  onClose: () => void;
  artwork: Artwork;
  artWidthInches: number;
  artHeightInches: number;
  selectedPrintLabel?: string;
  selectedFrame: FrameMolding | null;
  matboardWidth: number;
  matboardColorLabel: string;
  glazingLabel: string;
  breakdown: PriceBreakdown;
  whatsappNumber: string;
}

export function InquiryModal({
  isOpen,
  onClose,
  artwork,
  artWidthInches,
  artHeightInches,
  selectedPrintLabel,
  selectedFrame,
  matboardWidth,
  matboardColorLabel,
  glazingLabel,
  breakdown,
  whatsappNumber,
}: InquiryModalProps) {
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [savedLead, setSavedLead] = useState<CustomerLead | null>(null);
  const [waUrl, setWaUrl] = useState<string | null>(null);

  if (!isOpen) return null;

  const isSold = artwork.status === 'sold';
  const isFramed = selectedFrame !== null;
  const effectiveMat = selectedFrame && !selectedFrame.isFloater ? matboardWidth : 0;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      setError('Please enter your name.');
      return;
    }
    if (phone.replace(/[^\d+]/g, '').length < 7) {
      setError('Please enter a valid phone or WhatsApp number.');
      return;
    }
    setError('');

    const lead = leadService.submitInquiry({
      customerName: customerName.trim(),
      phone: phone.trim(),
      email: email.trim(),
      notes: notes.trim(),
      inquiryType: isSold ? 'commission_or_print' : 'acquisition',
      artworkId: artwork.id,
      artworkTitle: artwork.title,
      artworkDimensions: formatDimensions(artWidthInches, artHeightInches, artwork.depthInches),
      selectedFrameSKU: selectedFrame ? selectedFrame.sku : 'UNFRAMED',
      selectedFrameName: selectedFrame ? selectedFrame.name : 'No Frame (Unframed)',
      matboardWidth: effectiveMat,
      matboardColor: effectiveMat > 0 ? matboardColorLabel : 'None',
      glazing: selectedFrame ? glazingLabel : 'None',
      printSize: selectedPrintLabel,
      priceBreakdown: breakdown,
      totalPriceINR: breakdown.totalPriceINR,
    });

    const url = buildWhatsAppUrl(whatsappNumber, lead);
    setSavedLead(lead);
    setWaUrl(url);

    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleClose = () => {
    setSavedLead(null);
    setWaUrl(null);
    setError('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inquiry-modal-title"
    >
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto border border-[#E7E3DC] bg-[#FAF9F6] p-6 shadow-2xl sm:p-7">
        <div className="flex items-start justify-between gap-4 border-b border-[#E7E3DC] pb-4">
          <div>
            <p className="text-[11px] tracking-[0.18em] text-[#B08D57] uppercase">
              {isSold ? 'Commission / Print Inquiry' : 'Artwork Acquisition Inquiry'}
            </p>
            <h2 id="inquiry-modal-title" className="font-editorial mt-1 text-2xl text-[#18181B]">
              {artwork.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close inquiry modal"
            className="border border-[#E7E3DC] bg-white p-1.5 text-[#77716A] hover:text-[#18181B]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Strip — Separates Artwork Price from Optional Framing */}
        <div className="mt-4 space-y-1.5 border border-[#E7E3DC] bg-white p-4 text-xs">
          <div className="flex justify-between">
            <span className="text-[#77716A]">Work</span>
            <span className="font-medium text-[#18181B]">
              {selectedPrintLabel ? `Print · ${selectedPrintLabel}` : `Original (${artwork.medium})`}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#77716A]">Artwork Dimensions</span>
            <span className="font-medium text-[#18181B]">
              {formatDimensions(artWidthInches, artHeightInches)}
            </span>
          </div>
          {!isSold && (
            <div className="flex justify-between">
              <span className="text-[#77716A]">Original Artwork Price</span>
              <span className="font-medium text-[#18181B]">
                {formatINR(breakdown.artworkBasePriceINR)}
              </span>
            </div>
          )}

          {isFramed ? (
            <>
              <div className="flex justify-between border-t border-[#E7E3DC] pt-1.5">
                <span className="text-[#77716A]">
                  Optional Frame ({selectedFrame.name} · {selectedFrame.sku})
                </span>
                <span className="font-medium text-[#18181B]">
                  {formatINR(breakdown.frameCostINR)}
                </span>
              </div>
              {effectiveMat > 0 && (
                <div className="flex justify-between">
                  <span className="text-[#77716A]">
                    Optional Matboard ({effectiveMat}&quot; {matboardColorLabel})
                  </span>
                  <span className="font-medium text-[#18181B]">
                    {formatINR(breakdown.matCostINR)}
                  </span>
                </div>
              )}
              {breakdown.glazingCostINR > 0 && (
                <div className="flex justify-between">
                  <span className="text-[#77716A]">Optional Glazing ({glazingLabel})</span>
                  <span className="font-medium text-[#18181B]">
                    {formatINR(breakdown.glazingCostINR)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#77716A]">Outer Framed Size</span>
                <span className="font-medium text-[#18181B]">
                  {formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}
                </span>
              </div>
            </>
          ) : (
            <div className="flex justify-between">
              <span className="text-[#77716A]">Framing</span>
              <span className="text-[#18181B]">Unframed (Artwork Only)</span>
            </div>
          )}

          <div className="flex justify-between border-t border-[#E7E3DC] pt-2 text-sm">
            <span className="font-medium text-[#18181B]">
              {isSold ? 'Estimated Reference' : 'Total Price'}
            </span>
            <span className="font-editorial text-lg font-medium text-[#18181B]">
              {formatINR(breakdown.totalPriceINR)}
            </span>
          </div>
        </div>

        {savedLead ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-2.5 border border-[#B08D57]/40 bg-white p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#B08D57]" />
              <div className="text-sm">
                <p className="font-medium text-[#18181B]">Inquiry &amp; Quotation Saved</p>
                <p className="mt-1 text-xs text-[#77716A]">
                  Reference ID: <span className="font-mono text-[#18181B]">{savedLead.id}</span>
                </p>
              </div>
            </div>

            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center justify-center gap-2 bg-[#18181B] px-5 py-3.5 text-xs font-medium tracking-[0.16em] text-[#FAF9F6] uppercase hover:bg-[#B08D57]"
              >
                <MessageCircle className="h-4 w-4" />
                Open WhatsApp Chat
              </a>
            ) : (
              <div className="flex items-start gap-2.5 border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-900">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">Artist WhatsApp Number Not Configured</p>
                  <p className="mt-1">
                    Your inquiry has been saved locally in the Admin Leads log. To enable
                    one-click WhatsApp dispatch, configure the studio WhatsApp number in{' '}
                    <Link
                      to="/admin"
                      onClick={handleClose}
                      className="font-medium underline underline-offset-2"
                    >
                      Admin → Settings
                    </Link>
                    .
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="w-full border border-[#E7E3DC] bg-white py-2.5 text-xs tracking-[0.14em] text-[#18181B] uppercase hover:border-[#18181B]"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error && (
              <p className="border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </p>
            )}
            <div>
              <label className="block text-xs font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Your Name *
              </label>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g. Ananya Sharma"
                className="mt-1.5 w-full border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Phone / WhatsApp Number *
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. +91 98XXXXXXXX"
                className="mt-1.5 w-full border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Email (Optional)
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="collector@domain.com"
                className="mt-1.5 w-full border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium tracking-[0.12em] text-[#77716A] uppercase">
                Additional Notes (Optional)
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  isSold
                    ? 'Specify desired dimensions or preferred medium for a similar commission...'
                    : 'Delivery city, hanging preferences, or viewing requests...'
                }
                className="mt-1.5 w-full border border-[#E7E3DC] bg-white px-3.5 py-2.5 text-sm text-[#18181B] focus:border-[#18181B] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 bg-[#18181B] px-5 py-3.5 text-xs font-medium tracking-[0.16em] text-[#FAF9F6] uppercase transition-colors hover:bg-[#B08D57]"
            >
              <MessageCircle className="h-4 w-4" />
              Save Inquiry &amp; Proceed to WhatsApp
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
