import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, MessageCircle, X } from 'lucide-react';
import type { Artwork } from '../../types/artwork';
import type { FrameMolding, PriceBreakdown } from '../../types/framing';
import type { CustomerLead } from '../../types/lead';
import { getRepositoryProvider } from '../../repositories';
import { isRepositoryError } from '../../repositories/errors';
import { buildWhatsAppUrl } from '../../services/leadService';
import { formatDimensions, formatINR } from '../../utils/formatCurrency';
import { InquiryIdempotencyTracker } from '../../utils/idempotency';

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

interface InquiryContactDraft {
  customerName: string;
  phone: string;
  email: string;
}

const INQUIRY_DRAFT_KEY = 'sketchupsid_inquiry_draft_v1';

function readInquiryDraft(): InquiryContactDraft {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return { customerName: '', phone: '', email: '' };
    }
    const raw = window.sessionStorage.getItem(INQUIRY_DRAFT_KEY);
    if (!raw) return { customerName: '', phone: '', email: '' };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { customerName: '', phone: '', email: '' };
    }
    const p = parsed as Record<string, unknown>;
    return {
      customerName: typeof p.customerName === 'string' ? p.customerName : '',
      phone: typeof p.phone === 'string' ? p.phone : '',
      email: typeof p.email === 'string' ? p.email : '',
    };
  } catch {
    return { customerName: '', phone: '', email: '' };
  }
}

function writeInquiryDraft(draft: InquiryContactDraft): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(INQUIRY_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or restricted sessionStorage environments
  }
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
  const initialDraft = readInquiryDraft();
  const [customerName, setCustomerName] = useState(initialDraft.customerName);
  const [phone, setPhone] = useState(initialDraft.phone);
  const [email, setEmail] = useState(initialDraft.email);
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savedLead, setSavedLead] = useState<CustomerLead | null>(null);
  const [waUrl, setWaUrl] = useState<string | null>(null);
  const idempotencyTrackerRef = useRef<InquiryIdempotencyTracker>(
    new InquiryIdempotencyTracker('inq')
  );
  const wasOpenRef = useRef(isOpen);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Reset confirmation/WhatsApp state when switching artworks or reopening
  useEffect(() => {
    setSavedLead(null);
    setWaUrl(null);
    setError('');
    setNotes('');
    setIsSubmitting(false);
    idempotencyTrackerRef.current.reset();
  }, [artwork.id]);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const latestDraft = readInquiryDraft();
      setCustomerName(latestDraft.customerName);
      setPhone(latestDraft.phone);
      setEmail(latestDraft.email);
      setSavedLead(null);
      setWaUrl(null);
      setError('');
      setNotes('');
      setIsSubmitting(false);
      idempotencyTrackerRef.current.reset();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSavedLead(null);
        setWaUrl(null);
        setError('');
        setNotes('');
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      previousFocusRef.current?.focus();
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isSold = artwork.status === 'sold';
  const isFramed = selectedFrame !== null;
  const effectiveMat = selectedFrame && !selectedFrame.isFloater ? matboardWidth : 0;

  const updateContactField = (field: keyof InquiryContactDraft, value: string) => {
    const nextDraft: InquiryContactDraft = {
      customerName: field === 'customerName' ? value : customerName,
      phone: field === 'phone' ? value : phone,
      email: field === 'email' ? value : email,
    };
    if (field === 'customerName') setCustomerName(value);
    if (field === 'phone') setPhone(value);
    if (field === 'email') setEmail(value);
    writeInquiryDraft(nextDraft);
  };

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

    const leadPayload = {
      customerName: customerName.trim(),
      phone: phone.trim(),
      email: email.trim(),
      notes: notes.trim(),
      inquiryType: (isSold ? 'commission_or_print' : 'acquisition') as
        | 'commission_or_print'
        | 'acquisition',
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
    };
    const payloadFingerprint = JSON.stringify(leadPayload);
    const idempotencyKey = idempotencyTrackerRef.current.prepareKeyForPayload(payloadFingerprint);

    try {
      const provider = getRepositoryProvider();
      const lead = await provider.inquiries.create({
        ...leadPayload,
        idempotencyKey,
      });

      const url = buildWhatsAppUrl(whatsappNumber, lead);
      setSavedLead(lead);
      setWaUrl(url);
      idempotencyTrackerRef.current.reset();

      if (url && typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      if (isRepositoryError(err) && (err.code === 'CONFLICT' || err.status === 409)) {
        idempotencyTrackerRef.current.markConflict(payloadFingerprint);
      }
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to save your inquiry right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setSavedLead(null);
    setWaUrl(null);
    setError('');
    setNotes('');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#171717]/65 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inquiry-modal-title"
      onClick={handleClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto overscroll-contain border-t border-[#171717] bg-[#F4EBDD] p-5 pb-8 shadow-2xl sm:max-h-[90vh] sm:border sm:p-7"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#171717]/20 pb-4">
          <div className="min-w-0">
            <p className="font-mono text-[10px] tracking-[0.2em] text-[#B94E35] uppercase">
              {isSold ? 'Commission / Print Inquiry' : 'Artwork Acquisition Inquiry'}
            </p>
            <h2 id="inquiry-modal-title" className="font-serif mt-1 text-2xl text-[#171717] sm:text-3xl">
              {artwork.title}
            </h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={handleClose}
            aria-label="Close inquiry modal"
            className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center border border-[#171717]/25 bg-[#F4EBDD] p-1.5 text-[#171717] hover:border-[#171717] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="mt-4 space-y-1.5 border border-[#171717]/15 bg-[#E8DFD0] p-4 text-xs">
          <div className="flex justify-between">
            <span className="text-[#171717]/70">Work</span>
            <span className="font-medium text-[#171717]">
              {selectedPrintLabel ? `Print · ${selectedPrintLabel}` : `Original (${artwork.medium})`}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#171717]/70">Dimensions</span>
            <span className="font-mono text-[#171717]">
              {formatDimensions(artWidthInches, artHeightInches)}
            </span>
          </div>
          {isSold ? (
            <div className="flex justify-between">
              <span className="text-[#171717]/70">Artwork / Commission Quote</span>
              <span className="font-mono text-[#171717]">Discussed with Artist</span>
            </div>
          ) : (
            <div className="flex justify-between">
              <span className="text-[#171717]/70">
                {selectedPrintLabel ? 'Archival Print Price' : 'Original Artwork Price'}
              </span>
              <span className="font-mono text-[#171717]">
                {formatINR(breakdown.artworkBasePriceINR)}
              </span>
            </div>
          )}

          {isFramed ? (
            <>
              <div className="flex justify-between border-t border-[#171717]/15 pt-1.5">
                <span className="text-[#171717]/70">
                  Optional Frame ({selectedFrame.name} · {selectedFrame.sku})
                </span>
                <span className="font-mono text-[#171717]">
                  {formatINR(breakdown.frameCostINR)}
                </span>
              </div>
              {effectiveMat > 0 && (
                <div className="flex justify-between">
                  <span className="text-[#171717]/70">
                    Optional Matboard ({effectiveMat}&quot; {matboardColorLabel})
                  </span>
                  <span className="font-mono text-[#171717]">
                    {formatINR(breakdown.matCostINR)}
                  </span>
                </div>
              )}
              {breakdown.glazingCostINR > 0 && (
                <div className="flex justify-between">
                  <span className="text-[#171717]/70">Optional Glazing ({glazingLabel})</span>
                  <span className="font-mono text-[#171717]">
                    {formatINR(breakdown.glazingCostINR)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#171717]/70">Outer Framed Size</span>
                <span className="font-mono text-[#171717]">
                  {formatDimensions(breakdown.outerWidthInches, breakdown.outerHeightInches)}
                </span>
              </div>
            </>
          ) : (
            <div className="flex justify-between">
              <span className="text-[#171717]/70">Framing</span>
              <span className="font-mono text-[#171717]">Unframed (Artwork Only)</span>
            </div>
          )}

          <div className="flex justify-between border-t border-[#171717]/20 pt-2 text-sm">
            <span className="font-medium text-[#171717]">
              {isSold ? 'Estimated Framing Reference' : 'Total Price'}
            </span>
            <span className="font-serif text-xl font-medium text-[#171717]">
              {formatINR(breakdown.totalPriceINR)}
            </span>
          </div>
          <p className="pt-1 font-mono text-[10px] leading-relaxed text-[#77716A]">
            Shipping and protective packaging arrangements will be confirmed with the artist during
            inquiry.
          </p>
        </div>

        {savedLead ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-2.5 border border-[#171717]/20 bg-white p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#244FDC]" />
              <div className="text-sm">
                <p className="font-medium text-[#171717]">Inquiry &amp; Quotation Saved</p>
                <p className="mt-1 font-mono text-xs text-[#171717]/70">
                  Reference ID:{' '}
                  <span className="text-[#171717]">{savedLead.inquiryNumber || savedLead.id}</span>
                </p>
              </div>
            </div>

            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center justify-center gap-2 bg-[#171717] px-5 py-3.5 font-mono text-[11px] font-medium tracking-[0.18em] text-[#F4EBDD] uppercase hover:bg-[#B94E35]"
              >
                <MessageCircle className="h-4 w-4" />
                Open WhatsApp Chat
              </a>
            ) : (
              <div className="flex items-start gap-2.5 border-l-2 border-[#E9C943] bg-[#E8DFD0] p-4 text-xs leading-relaxed text-[#171717]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B94E35]" />
                <div>
                  <p className="font-medium">Inquiry Recorded</p>
                  <p className="mt-1 text-[#171717]/80">
                    Your inquiry reference ({savedLead.id}) has been saved. Please contact the
                    studio directly via the Contact page if immediate assistance is needed.
                  </p>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="w-full border border-[#171717]/25 bg-white py-2.5 font-mono text-xs tracking-[0.16em] text-[#171717] uppercase hover:border-[#171717]"
            >
              Done
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error && (
              <p
                role="alert"
                className="border-l-2 border-[#B94E35] bg-white px-3 py-2 text-xs text-[#B94E35]"
              >
                {error}
              </p>
            )}
            <div>
              <label
                htmlFor="inquiry-name"
                className="block font-mono text-[10px] tracking-[0.16em] text-[#171717]/75 uppercase"
              >
                Your Name *
              </label>
              <input
                id="inquiry-name"
                type="text"
                required
                value={customerName}
                onChange={(e) => updateContactField('customerName', e.target.value)}
                placeholder="e.g. Ananya Sharma"
                className="mt-1.5 w-full border border-[#171717]/25 bg-white px-3.5 py-2.5 text-sm text-[#171717] focus:border-[#171717] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="inquiry-phone"
                className="block font-mono text-[10px] tracking-[0.16em] text-[#171717]/75 uppercase"
              >
                Phone / WhatsApp Number *
              </label>
              <input
                id="inquiry-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => updateContactField('phone', e.target.value)}
                placeholder="e.g. +91 98XXXXXXXX"
                className="mt-1.5 w-full border border-[#171717]/25 bg-white px-3.5 py-2.5 text-sm text-[#171717] focus:border-[#171717] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="inquiry-email"
                className="block font-mono text-[10px] tracking-[0.16em] text-[#171717]/75 uppercase"
              >
                Email (Optional)
              </label>
              <input
                id="inquiry-email"
                type="email"
                value={email}
                onChange={(e) => updateContactField('email', e.target.value)}
                placeholder="collector@domain.com"
                className="mt-1.5 w-full border border-[#171717]/25 bg-white px-3.5 py-2.5 text-sm text-[#171717] focus:border-[#171717] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="inquiry-notes"
                className="block font-mono text-[10px] tracking-[0.16em] text-[#171717]/75 uppercase"
              >
                Additional Notes (Optional)
              </label>
              <textarea
                id="inquiry-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  isSold
                    ? 'Specify desired dimensions or preferred medium for a similar commission...'
                    : 'Delivery city, hanging preferences, or viewing requests...'
                }
                className="mt-1.5 w-full border border-[#171717]/25 bg-white px-3.5 py-2.5 text-sm text-[#171717] focus:border-[#171717] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="flex w-full items-center justify-center gap-2 bg-[#171717] px-5 py-3.5 font-mono text-[11px] font-medium tracking-[0.18em] text-[#F4EBDD] uppercase transition-colors hover:bg-[#B94E35] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <MessageCircle className="h-4 w-4" />
              {isSubmitting ? 'Saving Inquiry...' : 'Save Inquiry & Proceed to WhatsApp'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
