import { shell } from 'electron';
import type { CalendarState } from '../../../packages/protocol/src/google-calendar.ts';
type Input = { action: 'configure' | 'authorize' | 'disconnect' | 'check'; clientId?: string; clientSecret?: string; access?: 'read-only' | 'read-write' };
export async function calendarConnection(request: (input?: Input) => Promise<unknown>, input?: Input): Promise<CalendarState> {
  if (input && !['configure', 'authorize', 'disconnect', 'check'].includes(input.action)) throw new Error('Unknown calendar action.');
  const result = await request(input);
  if (input?.action === 'authorize') {
    const url = new URL((result as { url: string }).url);
    if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth') throw new Error('Invalid Google authorization URL.');
    await shell.openExternal(url.toString());
    return await request() as CalendarState;
  }
  return result as CalendarState;
}
