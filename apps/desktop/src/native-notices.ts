import type { Notification } from 'electron';

export type NativeNoticeResult = { status: 'sent' } | { status: 'failed' | 'uncertain'; error: string };

/** A native show receipt confirms OS admission, not that the owner saw the banner. */
export function showNativeNotice(create: () => Pick<Notification, 'once' | 'show'>, timeout = 10000, failedAfterAdmission?: (error: string) => void): Promise<NativeNoticeResult> {
  return new Promise(resolve => {
    let settled = false, admitted = false;
    const finish = (result: NativeNoticeResult) => { if (settled) return; settled = true; clearTimeout(timer); resolve(result); };
    const timer = setTimeout(() => finish({ status: 'uncertain', error: 'Windows did not confirm notification delivery.' }), timeout);
    try {
      const notice = create();
      notice.once('show', () => { admitted = true; finish({ status: 'sent' }); });
      notice.once('failed', (_event, error) => {
        const detail = String(error).slice(0, 500);
        if (admitted || settled) failedAfterAdmission?.(detail);
        else finish({ status: 'failed', error: detail });
      });
      notice.show();
    } catch { finish({ status: 'failed', error: 'Native notification creation failed.' }); }
  });
}
