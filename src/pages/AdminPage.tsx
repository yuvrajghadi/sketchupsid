import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { useArtistSettings } from '../hooks/useArtistSettings';
import { useDocumentMeta } from '../hooks/useDocumentMeta';
import { ArtworkManager } from '../components/admin/ArtworkManager';
import { FrameManager } from '../components/admin/FrameManager';
import { LeadsManager } from '../components/admin/LeadsManager';
import { SettingsManager } from '../components/admin/SettingsManager';

type AdminTab = 'artworks' | 'frames' | 'leads' | 'settings';

const TABS: { id: AdminTab; label: string }[] = [
  { id: 'artworks', label: 'Artworks' },
  { id: 'frames', label: 'Frame Mouldings' },
  { id: 'leads', label: 'Customer Leads' },
  { id: 'settings', label: 'Studio Settings' },
];

export function AdminPage() {
  const { settings } = useArtistSettings();
  const [activeTab, setActiveTab] = useState<AdminTab>('artworks');

  useDocumentMeta({
    title: `Artist Admin (Local Demo) — ${settings.artistName}`,
    description: 'Manage studio artworks, custom frame mouldings, leads, and artist settings.',
    canonicalPath: '/admin',
  });

  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border border-[#B08D57]/50 bg-white px-4 py-3">
        <div className="flex items-center gap-2.5 text-xs text-[#8C6D3F]">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span className="font-medium tracking-[0.12em] uppercase">
            Local Demo — Not Protected for Production
          </span>
        </div>
        <span className="text-[11px] text-[#77716A]">
          Data persists in browser localStorage (replace storageService with Supabase for production)
        </span>
      </div>

      <div className="mt-6 flex flex-col justify-between gap-4 border-b border-[#E7E3DC] pb-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#B08D57] uppercase">Studio Management</p>
          <h1 className="font-editorial mt-1 text-3xl text-[#18181B]">Artist Admin Dashboard</h1>
        </div>

        <nav className="swatch-scroll flex gap-2 overflow-x-auto" aria-label="Admin sections">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 border px-4 py-2 text-xs font-medium tracking-[0.12em] uppercase transition-colors ${
                  active
                    ? 'border-[#18181B] bg-[#18181B] text-[#FAF9F6]'
                    : 'border-[#E7E3DC] bg-white text-[#77716A] hover:border-[#18181B] hover:text-[#18181B]'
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
        {activeTab === 'leads' && <LeadsManager />}
        {activeTab === 'settings' && <SettingsManager />}
      </div>
    </div>
  );
}
