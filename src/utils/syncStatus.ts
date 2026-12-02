export type SyncStateValue = 'idle' | 'syncing' | 'ok' | 'error' | 'not_configured';

export interface SyncStatusState {
  state: SyncStateValue;
  message?: string;
  lastSynced?: string;
}

type Listener = () => void;

let currentStatus: SyncStatusState = {
  state: 'idle',
};

const listeners = new Set<Listener>();

export function getSyncStatus(): SyncStatusState {
  return currentStatus;
}

export function setSyncStatus(
  next: SyncStatusState | ((prev: SyncStatusState) => SyncStatusState)
): void {
  const resolved = typeof next === 'function' ? next(currentStatus) : next;
  currentStatus = {
    ...resolved,
    lastSynced: resolved.lastSynced ?? currentStatus.lastSynced,
  };
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeSyncStatus(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
