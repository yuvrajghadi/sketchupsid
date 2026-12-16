import { useState } from 'react';
import { LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { ArtworkManager } from '../components/admin/ArtworkManager';
import { FrameManager } from '../components/admin/FrameManager';
import { JournalManager } from '../components/admin/JournalManager';
import { LeadsManager } from '../components/admin/LeadsManager';
import { SettingsManager } from '../components/admin/SettingsManager';

type AdminTab = 'artworks' | 'frames' | 'journal' | 'leads' | 'settings';

export interface AdminSessionContext {
  providerKind: 'supabase';
  email: string | null;
  isAal2Verified: boolean;
  hasTotpEnrolled: boolean;
  onSignOut: () => void;
  onOpenMfaSetup?: () => void;
}

export interface AdminPageProps {
  sessionContext?: AdminSessionContext;
}

const TABS: { id: AdminTab; label: string }[] = [
  { id: 'artworks', label: 'Artworks' },
  { id: 'frames', label: 'Frame Mouldings' },
  { id: 'journal', label: 'Journal' },
  { id: 'leads', label: 'Customer Leads' },
  { id: 'settings', label: 'Studio Settings' },
];

export function AdminPage({ sessionContext }: AdminPageProps = {}) {
  const { settings } = useArtistSettings();
  const [activeTab, setActiveTab] = useState<AdminTab>('artworks');

  useDocumentMeta({
    title: sessionContext
      ? `Artist Admin — ${settings.artistName}`
      : `Artist Admin (Local Demo) — ${settings.artistName}`,
    description: 'Manage studio artworks, custom frame mouldings, leads, and artist settings.',
    canonicalPath: '/admin',
  });

  return (
    <div className="mx-auto max-w-7xl overflow-x-hidden px-4 py-10 sm:px-6 lg:px-8">
      {sessionContext ? (
        <div className="flex flex-wrap items-center justify-between gap-4 border border-[#244FDC]/30 bg-white px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#171717]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#244FDC]" />
            <span className="font-mono font-medium tracking-[0.12em] uppercase">
              Authenticated Studio Session
            </span>
            {sessionContext.email && (
              <span className="font-mono text-[11px] text-[#171717]/70">
                · {sessionContext.email}
              </span>
            )}
            <span
              className={`border px-2 py-0.5 font-mono text-[10px] tracking-[0.1em] uppercase ${
                sessionContext.isAal2Verified
                  ? 'border-emerald-700/30 bg-emerald-50 text-emerald-800'
                  : 'border-[#171717]/20 bg-[#F4EBDD]/60 text-[#171717]/70'
              }`}
            >
              {sessionContext.isAal2Verified ? 'MFA AAL2 Verified' : 'AAL1 Session'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!sessionContext.hasTotpEnrolled && sessionContext.onOpenMfaSetup && (
              <button
                type="button"
                onClick={sessionContext.onOpenMfaSetup}
                className="border border-[#244FDC]/30 px-3 py-1.5 font-mono text-[11px] tracking-[0.12em] text-[#244FDC] uppercase hover:bg-[#244FDC] hover:text-white"
              >
                Enable 2FA
              </button>
            )}
            <button
              type="button"
              onClick={sessionContext.onSignOut}
              className="inline-flex items-center gap-1.5 border border-[#171717]/25 px-3 py-1.5 font-mono text-[11px] tracking-[0.12em] text-[#171717] uppercase hover:border-[#171717]"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 border border-[#E9C943] bg-white px-4 py-3">
          <div className="flex items-center gap-2.5 text-xs text-[#171717]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#B94E35]" />
            <span className="font-mono font-medium tracking-[0.12em] uppercase">
              Local Demo — Not Protected for Production
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#A7A19A]">
            Data persists in browser localStorage (set VITE_DATA_PROVIDER=supabase for production)
          </span>
        </div>
      )}

      <div className="mt-6 flex flex-col justify-between gap-4 border-b border-[#171717]/15 pb-4 sm:flex-row sm:items-end">
        <div>
          <p className="font-mono text-[10px] tracking-[0.2em] text-[#B94E35] uppercase">
            {settings.artistName} · Studio Management
          </p>
          <h1 className="font-serif mt-1 text-3xl text-[#171717]">Artist Admin Dashboard</h1>
        </div>

        <nav
          className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
          aria-label="Admin sections"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[42px] border px-3.5 py-2 text-center font-mono text-[11px] font-medium tracking-[0.12em] uppercase transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#244FDC] sm:px-4 sm:text-xs ${
                  active
                    ? 'border-[#171717] bg-[#171717] text-[#F4EBDD]'
                    : 'border-[#171717]/20 bg-white text-[#171717]/70 hover:border-[#171717] hover:text-[#171717]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="mt-8">
        {activeTab === 'artworks' && <ArtworkManager />}
        {activeTab === 'frames' && <FrameManager />}
        {activeTab === 'journal' && <JournalManager />}
        {activeTab === 'leads' && <LeadsManager />}
        {activeTab === 'settings' && <SettingsManager />}
      </div>
    </div>
  );
}
