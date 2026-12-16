import { useCallback, useEffect, useState } from 'react';
import { Download, Eye, RefreshCw, X } from 'lucide-react';
import { getRepositoryProvider } from '../../repositories';
import {
  ALL_LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  type CustomerLead,
  type LeadStatus,
} from '../../types/lead';
import { formatDimensions, formatINR } from '../../utils/formatCurrency';

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getStatusBadgeClass(status: LeadStatus): string {
  switch (status) {
    case 'contacted':
    case 'awaiting_customer':
    case 'quoted':
      return 'border-amber-300 bg-amber-50 text-amber-900';
    case 'converted':
      return 'border-emerald-300 bg-emerald-50 text-emerald-800';
    case 'closed':
      return 'border-zinc-300 bg-zinc-100 text-zinc-700';
    case 'spam':
      return 'border-red-300 bg-red-50 text-red-800';
    case 'new':
    default:
      return 'border-[#B08D57]/50 bg-[#FAF9F6] text-[#8C6D3F]';
  }
}

export function LeadsManager() {
  const [leads, setLeads] = useState<CustomerLead[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedLead, setSelectedLead] = useState<CustomerLead | null>(null);
  const [detailStatus, setDetailStatus] = useState<LeadStatus>('new');
  const [detailInternalNotes, setDetailInternalNotes] = useState('');
  const [detailError, setDetailError] = useState('');
  const [isSavingDetail, setIsSavingDetail] = useState(false);

  const loadLeads = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const provider = getRepositoryProvider();
      const items = await provider.inquiries.getAll();
      setLeads(items);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to load customer inquiries.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLeads();
  }, [loadLeads]);

  const openDetailsModal = (lead: CustomerLead) => {
    setSelectedLead(lead);
    setDetailStatus(lead.status);
    setDetailInternalNotes(lead.internalNotes ?? '');
    setDetailError('');
  };

  const handleStatusChange = async (lead: CustomerLead, nextStatus: LeadStatus) => {
    if (updatingId || lead.status === nextStatus) return;
    setUpdatingId(lead.id);
    setError('');
    try {
      const provider = getRepositoryProvider();
      const updated = await provider.inquiries.updateStatus(lead.id, nextStatus);
      setLeads((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      if (selectedLead?.id === updated.id) {
        setSelectedLead(updated);
        setDetailStatus(updated.status);
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to update inquiry status.'
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const handleSaveDetails = async () => {
    if (!selectedLead || isSavingDetail) return;
    setIsSavingDetail(true);
    setDetailError('');
    try {
      const provider = getRepositoryProvider();
      const updated = await provider.inquiries.update(selectedLead.id, {
        status: detailStatus,
        internalNotes: detailInternalNotes,
      });
      setLeads((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setSelectedLead(updated);
      setDetailStatus(updated.status);
      setDetailInternalNotes(updated.internalNotes ?? '');
    } catch (err) {
      setDetailError(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to save CRM updates.'
      );
    } finally {
      setIsSavingDetail(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    if (isExporting) return;
    setIsExporting(true);
    setError('');
    try {
      const provider = getRepositoryProvider();
      const data = await provider.inquiries.exportLeads(format);
      const stamp = new Date().toISOString().slice(0, 10);
      if (format === 'json') {
        triggerDownload(`gallery-leads-${stamp}.json`, data, 'application/json');
      } else {
        triggerDownload(`gallery-leads-${stamp}.csv`, data, 'text/csv;charset=utf-8;');
      }
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : 'Failed to export inquiry records.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-editorial text-2xl text-[#18181B]">
            Customer Inquiries ({leads.length})
          </h2>
          <p className="text-xs text-[#77716A]">
            Every WhatsApp acquisition and commission inquiry saved with full quotation details.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void loadLeads()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs font-medium tracking-[0.12em] uppercase hover:border-[#18181B] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            disabled={isExporting || isLoading}
            className="inline-flex items-center gap-1.5 border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs font-medium tracking-[0.12em] uppercase hover:border-[#18181B] disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            disabled={isExporting || isLoading}
            className="inline-flex items-center gap-1.5 border border-[#18181B] bg-[#18181B] px-3.5 py-2 text-xs font-medium tracking-[0.12em] text-[#FAF9F6] uppercase hover:bg-[#B08D57] disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-l-2 border-[#B94E35] bg-white px-4 py-3 text-xs text-[#B94E35]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadLeads()}
            className="border border-[#B94E35] px-3 py-1 text-[11px] font-medium uppercase hover:bg-[#B94E35] hover:text-white"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="border border-[#E7E3DC] bg-white p-10 text-center text-sm text-[#77716A]">
          Loading customer inquiries...
        </div>
      ) : leads.length === 0 ? (
        <div className="border border-[#E7E3DC] bg-white p-10 text-center text-sm text-[#77716A]">
          No customer inquiries recorded yet. Inquiries submitted from any artwork page or the
          Commission page will appear here.
        </div>
      ) : (
        <>
          {/* Mobile Card Stack (< md) */}
          <div className="space-y-3 md:hidden">
            {leads.map((lead) => (
              <div key={lead.id} className="space-y-3 border border-[#E7E3DC] bg-white p-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-[#18181B]">{lead.customerName}</p>
                    <p className="text-[#77716A]">{lead.phone}</p>
                  </div>
                  <span
                    className={`shrink-0 border px-2 py-0.5 text-[10px] tracking-[0.12em] uppercase ${getStatusBadgeClass(lead.status)}`}
                  >
                    {LEAD_STATUS_LABELS[lead.status]}
                  </span>
                </div>
                <div className="border-t border-[#E7E3DC] pt-2">
                  <p className="font-medium text-[#18181B]">{lead.artworkTitle}</p>
                  <p className="text-[#77716A]">
                    {lead.selectedFrameName} · {formatINR(lead.totalPriceINR)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <select
                    aria-label={`Status for ${lead.customerName}`}
                    value={lead.status}
                    disabled={updatingId === lead.id}
                    onChange={(e) => void handleStatusChange(lead, e.target.value as LeadStatus)}
                    className="min-h-[38px] flex-1 border border-[#E7E3DC] bg-white px-2.5 py-1.5 text-[11px] text-[#18181B]"
                  >
                    {ALL_LEAD_STATUSES.map((statusOption) => (
                      <option key={statusOption} value={statusOption}>
                        {LEAD_STATUS_LABELS[statusOption]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => openDetailsModal(lead)}
                    className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1 border border-[#E7E3DC] px-3 py-1.5 text-[11px] hover:border-[#18181B]"
                  >
                    <Eye className="h-3 w-3" />
                    Details
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop & Tablet Table (>= md) */}
          <div className="hidden overflow-x-auto border border-[#E7E3DC] bg-white md:block">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="border-b border-[#E7E3DC] bg-[#FAF9F6] text-[11px] tracking-[0.14em] text-[#77716A] uppercase">
                <tr>
                  <th className="px-4 py-3 font-medium">Collector</th>
                  <th className="px-4 py-3 font-medium">Artwork</th>
                  <th className="px-4 py-3 font-medium">Selected Frame</th>
                  <th className="px-4 py-3 font-medium">Total</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E3DC]">
                {leads.map((lead) => (
                  <tr key={lead.id} className="hover:bg-[#FAF9F6]/60">
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-[#18181B]">{lead.customerName}</p>
                      <p className="text-[#77716A]">{lead.phone}</p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-medium text-[#18181B]">{lead.artworkTitle}</p>
                      <p className="text-[#77716A]">
                        {lead.printSize ? lead.printSize : lead.artworkDimensions}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-[#18181B]">
                      {lead.selectedFrameName}
                      <span className="block text-[11px] text-[#77716A]">
                        {lead.selectedFrameSKU}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 font-medium text-[#18181B]">
                      {formatINR(lead.totalPriceINR)}
                    </td>
                    <td className="px-4 py-3.5 text-[#77716A]">
                      {new Date(lead.createdAt).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-block border px-2 py-0.5 text-[10px] tracking-[0.12em] uppercase ${getStatusBadgeClass(lead.status)}`}
                      >
                        {LEAD_STATUS_LABELS[lead.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <select
                          aria-label={`Change status for ${lead.customerName}`}
                          value={lead.status}
                          disabled={updatingId === lead.id}
                          onChange={(e) =>
                            void handleStatusChange(lead, e.target.value as LeadStatus)
                          }
                          className="border border-[#E7E3DC] bg-white px-2.5 py-1 text-[11px] text-[#18181B] hover:border-[#18181B] disabled:opacity-60"
                        >
                          {ALL_LEAD_STATUSES.map((statusOption) => (
                            <option key={statusOption} value={statusOption}>
                              {LEAD_STATUS_LABELS[statusOption]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => openDetailsModal(lead)}
                          className="inline-flex items-center gap-1 border border-[#E7E3DC] px-2.5 py-1 text-[11px] hover:border-[#18181B]"
                        >
                          <Eye className="h-3 w-3" />
                          Details
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Lead Detail Modal */}
      {selectedLead && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedLead(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90dvh] w-full max-w-lg overflow-y-auto overscroll-contain border border-[#E7E3DC] bg-white p-5 sm:p-6"
          >
            <div className="flex items-start justify-between border-b border-[#E7E3DC] pb-3">
              <div>
                <p className="text-[11px] tracking-[0.16em] text-[#B08D57] uppercase">
                  Lead {selectedLead.inquiryNumber || selectedLead.id}
                </p>
                <h3 className="font-editorial mt-1 text-2xl text-[#18181B]">
                  {selectedLead.customerName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLead(null)}
                aria-label="Close lead details"
                className="flex min-h-[38px] min-w-[38px] items-center justify-center p-1 text-[#77716A] hover:text-[#18181B]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <dl className="mt-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Phone</dt>
                <dd className="font-medium text-[#18181B]">{selectedLead.phone}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Email</dt>
                <dd className="text-[#18181B]">{selectedLead.email || '—'}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Artwork</dt>
                <dd className="font-medium text-[#18181B]">{selectedLead.artworkTitle}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Artwork Size</dt>
                <dd className="text-[#18181B]">{selectedLead.artworkDimensions}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Frame</dt>
                <dd className="text-[#18181B]">
                  {selectedLead.selectedFrameName} ({selectedLead.selectedFrameSKU})
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Matboard</dt>
                <dd className="text-[#18181B]">
                  {selectedLead.matboardWidth > 0
                    ? `${selectedLead.matboardWidth}" (${selectedLead.matboardColor})`
                    : 'None'}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Glazing</dt>
                <dd className="text-[#18181B]">{selectedLead.glazing}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-[#77716A]">Outer Framed Size</dt>
                <dd className="text-[#18181B]">
                  {formatDimensions(
                    selectedLead.priceBreakdown.outerWidthInches,
                    selectedLead.priceBreakdown.outerHeightInches
                  )}
                </dd>
              </div>
              <div className="flex justify-between border-t border-[#E7E3DC] pt-2 text-sm font-medium">
                <dt>Estimated Total</dt>
                <dd>{formatINR(selectedLead.totalPriceINR)}</dd>
              </div>
              {selectedLead.notes && (
                <div className="border-t border-[#E7E3DC] pt-2">
                  <dt className="text-[#77716A]">Customer Message</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-[#18181B]">
                    {selectedLead.notes}
                  </dd>
                </div>
              )}
            </dl>

            <div className="mt-5 space-y-3 border-t border-[#E7E3DC] pt-4 text-xs">
              {detailError && (
                <p role="alert" className="border-l-2 border-[#B94E35] bg-[#FAF9F6] px-3 py-2 text-[#B94E35]">
                  {detailError}
                </p>
              )}
              <div>
                <label
                  htmlFor="detail-crm-status"
                  className="block font-medium text-[#77716A]"
                >
                  CRM Status
                </label>
                <select
                  id="detail-crm-status"
                  value={detailStatus}
                  onChange={(e) => setDetailStatus(e.target.value as LeadStatus)}
                  className="mt-1 w-full border border-[#E7E3DC] bg-white px-3 py-2 text-xs text-[#18181B]"
                >
                  {ALL_LEAD_STATUSES.map((statusOption) => (
                    <option key={statusOption} value={statusOption}>
                      {LEAD_STATUS_LABELS[statusOption]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="detail-internal-notes"
                  className="block font-medium text-[#77716A]"
                >
                  Admin Internal Notes (Private — never exposed publicly)
                </label>
                <textarea
                  id="detail-internal-notes"
                  rows={3}
                  value={detailInternalNotes}
                  onChange={(e) => setDetailInternalNotes(e.target.value)}
                  placeholder="Private artist follow-up notes, quotation terms, or shipping discussion..."
                  className="mt-1 w-full border border-[#E7E3DC] bg-white px-3 py-2 text-xs text-[#18181B]"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSaveDetails()}
                disabled={isSavingDetail}
                className="w-full bg-[#18181B] px-4 py-2.5 text-xs font-medium tracking-[0.14em] text-[#FAF9F6] uppercase hover:bg-[#B08D57] disabled:opacity-60"
              >
                {isSavingDetail ? 'Saving CRM Updates...' : 'Save CRM Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
