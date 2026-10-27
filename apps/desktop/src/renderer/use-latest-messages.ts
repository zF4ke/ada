import { useEffect, useRef } from 'react';

/** Only an explicit message reveal changes a retained history view. Ordinary navigation keeps it. */
export function useLatestMessages(reveal: () => void, refresh: () => Promise<unknown>, failed: () => void) {
  const current = useRef({ reveal, refresh, failed }); current.current = { reveal, refresh, failed };
  useEffect(() => window.ada.onLatestMessages(() => {
    const action = current.current;
    action.reveal();
    void Promise.all([window.ada.latestConversation(), action.refresh()]).catch(action.failed);
  }), []);
}
