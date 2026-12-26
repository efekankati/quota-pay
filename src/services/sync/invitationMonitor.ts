import type { InvitationRead } from './BillSyncService';

// Realtime is a hint. Only an authenticated read can replace the current view
// or retire a bill. Keep polling if an event was missed or a read was incomplete.
export function monitorInvitation(options: {
  read: () => Promise<InvitationRead>;
  accept: (result: InvitationRead) => void;
  subscribe: (refresh: () => void) => () => void;
  pending: () => object | undefined;
  flush: () => Promise<boolean>;
}) {
  let stopped = false;
  let generation = 0;
  let retryCount = 0;
  let lastWrite: object | undefined;
  let reading = false;
  async function refresh(resume = false) {
    if (stopped || (reading && !resume)) return;
    reading = true;
    const token = ++generation;
    const current = () => !stopped && token === generation;
    try {
      const result = await options.read();
      if (!current() || result.kind === 'retry') return;
      options.accept(result);
      if (result.kind !== 'live') {
        stop();
        return;
      }
      const write = options.pending();
      if (!write) return;
      if (lastWrite !== write || resume) retryCount = 0;
      lastWrite = write;
      if (retryCount++ < 3 && current()) await options.flush();
    } finally {
      if (current()) reading = false;
    }
  }
  const unsubscribe = options.subscribe(() => void refresh());
  function stop() {
    if (stopped) return;
    stopped = true;
    unsubscribe();
  }
  return { refresh, stop };
}
