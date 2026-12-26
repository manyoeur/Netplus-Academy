import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Cloud,
  CloudOff,
  Loader2,
  RefreshCw,
  CheckCircle2
} from 'lucide-react';
import { CloudSyncState, formatRelativeSyncTime } from '../../utils/courseCloudSync';

interface CloudSyncIndicatorProps {
  state: CloudSyncState;
  lastSyncAt: string | null;
  error?: string | null;
  onRetry?: () => void;
  variant?: 'default' | 'inverted';
  compact?: boolean;
}

export const CloudSyncIndicator: React.FC<CloudSyncIndicatorProps> = ({
  state,
  lastSyncAt,
  error,
  onRetry,
  variant = 'default',
  compact = false
}) => {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!lastSyncAt || state !== 'synced') return;
    const timer = window.setInterval(() => setTick(t => t + 1), 30_000);
    return () => window.clearInterval(timer);
  }, [lastSyncAt, state]);

  const relativeTime = formatRelativeSyncTime(lastSyncAt);
  const inverted = variant === 'inverted';

  const baseClasses =
    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors';

  if (state === 'syncing') {
    return (
      <span
        className={`${baseClasses} ${
          inverted
            ? 'bg-blue-500/20 border-blue-400/40 text-blue-100'
            : 'bg-blue-50 dark:bg-blue-950/60 border-blue-200 dark:border-blue-800 text-blue-700 dark:text-cyan-300'
        }`}
        role="status"
        aria-live="polite"
      >
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        <span>{compact ? 'Syncing…' : 'Syncing to Cloud…'}</span>
      </span>
    );
  }

  if (state === 'synced') {
    return (
      <span
        className={`${baseClasses} ${
          inverted
            ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-100'
            : 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
        }`}
        title={lastSyncAt ? `Last synced: ${new Date(lastSyncAt).toLocaleString()}` : 'Synced to Firestore'}
        role="status"
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>
          {compact
            ? 'Synced'
            : relativeTime
            ? `Cloud Synced · ${relativeTime}`
            : 'Cloud Synced'}
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            title="Refresh from Cloud"
            className="ml-0.5 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
        )}
      </span>
    );
  }

  if (state === 'error') {
    return (
      <span
        className={`${baseClasses} ${
          inverted
            ? 'bg-rose-500/25 border-rose-400/50 text-rose-100'
            : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
        }`}
        title={error || 'Could not sync with Firestore'}
        role="alert"
      >
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{compact ? 'Sync Error' : 'Cloud Sync Error'}</span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="ml-0.5 underline underline-offset-2 hover:opacity-80 transition-opacity"
          >
            Retry
          </button>
        )}
      </span>
    );
  }

  if (state === 'offline') {
    return (
      <span
        className={`${baseClasses} ${
          inverted
            ? 'bg-amber-500/20 border-amber-400/40 text-amber-100'
            : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300'
        }`}
        title="Working offline — changes saved locally"
      >
        <CloudOff className="w-3.5 h-3.5 shrink-0" />
        <span>{compact ? 'Local' : 'Offline · Local Cache'}</span>
      </span>
    );
  }

  return (
    <span
      className={`${baseClasses} ${
        inverted
          ? 'bg-white/10 border-white/20 text-slate-200'
          : 'bg-slate-50 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
      }`}
      title="Ready for cloud sync"
    >
      <Cloud className="w-3.5 h-3.5 shrink-0" />
      <span>{compact ? 'Ready' : 'Cloud Ready'}</span>
    </span>
  );
};
