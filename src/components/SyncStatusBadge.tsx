import React, { useState, useRef, useEffect, useSyncExternalStore } from 'react';
import { RefreshCw, CheckCircle2, AlertCircle, CloudOff, Cloud } from 'lucide-react';
import { getSyncStatus, subscribeSyncStatus } from '../utils/syncStatus';

interface SyncStatusBadgeProps {
  onRetrySync?: () => void | Promise<void>;
}

export const SyncStatusBadge: React.FC<SyncStatusBadgeProps> = ({ onRetrySync }) => {
  const status = useSyncExternalStore(subscribeSyncStatus, getSyncStatus, getSyncStatus);
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const getBadgeConfig = () => {
    switch (status.state) {
      case 'ok':
        return {
          classes: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 hover:bg-emerald-100/70',
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />,
          label: 'Synced',
          title: status.lastSynced ? `Synced at ${status.lastSynced}` : 'Synced with Supabase',
        };
      case 'syncing':
        return {
          classes: 'bg-amber-50 text-amber-700 border-amber-200/80',
          icon: <RefreshCw className="w-3.5 h-3.5 text-amber-600 animate-spin shrink-0" />,
          label: 'Syncing...',
          title: 'Syncing data with Supabase...',
        };
      case 'error':
        return {
          classes: 'bg-rose-50 text-rose-700 border-rose-200/80 hover:bg-rose-100/80',
          icon: <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />,
          label: 'Sync Error',
          title: status.message || 'Supabase sync error — click for details',
        };
      case 'not_configured':
        return {
          classes: 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200/70',
          icon: <CloudOff className="w-3.5 h-3.5 text-slate-500 shrink-0" />,
          label: 'Not Configured',
          title: status.message || 'Supabase is not configured',
        };
      case 'idle':
      default:
        return {
          classes: 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200/70',
          icon: <Cloud className="w-3.5 h-3.5 text-slate-500 shrink-0" />,
          label: 'Idle',
          title: 'Supabase sync idle',
        };
    }
  };

  const badge = getBadgeConfig();

  const handleRetryClick = async () => {
    if (!onRetrySync || status.state === 'syncing') return;
    await onRetrySync();
  };

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        title={badge.title}
        className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors cursor-pointer ${badge.classes}`}
      >
        {badge.icon}
        <span>{badge.label}</span>
      </button>

      {status.state === 'error' && onRetrySync && (
        <button
          type="button"
          onClick={handleRetryClick}
          title="Retry sync (push & pull)"
          className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-full bg-rose-600 hover:bg-rose-700 text-white transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span className="hidden sm:inline">Retry sync</span>
        </button>
      )}

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-72 bg-white rounded-xl border border-slate-200 shadow-lg p-3.5 z-50 text-left">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
              {badge.icon}
              <span>Supabase Sync: {badge.label}</span>
            </div>
            {status.lastSynced && (
              <span className="text-[11px] font-mono text-slate-400">
                {status.lastSynced}
              </span>
            )}
          </div>

          <div className="py-2 text-xs text-slate-600 break-words">
            {status.state === 'error' ? (
              <p className="text-rose-700 bg-rose-50 border border-rose-200/80 rounded-lg p-2 font-medium">
                {status.message || 'Unknown sync error.'}
              </p>
            ) : status.state === 'not_configured' ? (
              <p className="text-slate-500">
                {status.message ||
                  'Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to enable cloud sync.'}
              </p>
            ) : status.state === 'syncing' ? (
              <p className="text-amber-700">Synchronizing local data with Supabase...</p>
            ) : status.state === 'ok' ? (
              <p className="text-emerald-700">
                All changes synced{status.lastSynced ? ` at ${status.lastSynced}` : ''}.
              </p>
            ) : (
              <p className="text-slate-500">Ready to sync with Supabase.</p>
            )}
          </div>

          {onRetrySync && (
            <button
              type="button"
              disabled={status.state === 'syncing'}
              onClick={handleRetryClick}
              className="w-full mt-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white transition-colors cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${status.state === 'syncing' ? 'animate-spin' : ''}`}
              />
              <span>Retry sync</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
