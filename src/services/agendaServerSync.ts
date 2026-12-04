import {
  getAgendaChanges,
  loadAgendaSnapshot,
} from './agendaApi';
import {
  applyAgendaChanges,
  stateFromAgendaSnapshot,
  type AgendaSyncState,
} from './agendaSync';
import {
  agendaAppDataFromSyncState,
  type AgendaAppData,
} from './agendaStateAdapter';

export type AgendaServerSyncOptions = {
  isProfessional: boolean;
  onData: (data: AgendaAppData, state: AgendaSyncState) => void;
  onError: (error: Error) => void;
  pollIntervalMs?: number;
};

/**
 * Starts a snapshot-first, cursor-based sync loop. It is deliberately separate
 * from AppContext until every Firestore read/write has been migrated together.
 * Failed polls retry from the last confirmed cursor; an invalid change page
 * forces a fresh consistent snapshot rather than applying partial state.
 */
export function startAgendaServerSync(options: AgendaServerSyncOptions): () => void {
  const interval = Math.max(2000, options.pollIntervalMs ?? 5000);
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let state: AgendaSyncState | null = null;

  const report = (error: unknown) => {
    const normalized = error instanceof Error ? error : new Error(String(error));
    options.onError(normalized);
  };

  const publish = (next: AgendaSyncState) => {
    options.onData(agendaAppDataFromSyncState(next, options.isProfessional), next);
  };

  const schedule = (task: () => Promise<void>) => {
    if (stopped) return;
    timer = setTimeout(() => { void task(); }, interval);
  };

  const initialize = async (): Promise<void> => {
    if (stopped) return;
    try {
      const snapshot = await loadAgendaSnapshot();
      if (stopped) return;
      state = stateFromAgendaSnapshot(snapshot);
      publish(state);
      schedule(poll);
    } catch (error) {
      report(error);
      schedule(initialize);
    }
  };

  const poll = async (): Promise<void> => {
    if (stopped) return;
    if (!state) return initialize();
    try {
      const page = await getAgendaChanges(state.cursor);
      if (stopped) return;
      if (page.cursor !== state.cursor || page.changes.length > 0) {
        state = applyAgendaChanges(state, page.changes, page.cursor);
        publish(state);
      }
      schedule(poll);
    } catch (error) {
      report(error);
      // Reload the entire consistent snapshot if a cursor page is malformed;
      // transient request failures are also safe to recover this way.
      state = null;
      schedule(initialize);
    }
  };

  void initialize();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
