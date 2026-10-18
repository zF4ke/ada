export type CalendarState = { configured: boolean; connected: boolean; authorizing: boolean; error?: string;
  access?: 'unverified' | 'ready' | 'blocked'; checkedAt?: string; setupUrl?: string;
  apiSetup?: { calendar: string; tasks: string };
  tasks?: { access: 'unverified' | 'ready' | 'blocked' | 'permission-needed'; checkedAt?: string; error?: string; setupUrl?: string } };
