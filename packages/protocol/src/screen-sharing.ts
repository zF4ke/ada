export type ScreenShare = { id: string; name: string; kind: 'screen' | 'window'; startedAt: string };
export type ScreenSource = { id: string; name: string; kind: 'screen' | 'window'; thumbnail: string };
export type FrameRequest = { id: string; shareId: string; requestedAt: string; includeHistory?: boolean; historyFrames?: number };
export type ScreenFrame = { presentedAt: string; encodedAt: string; width: number; height: number; jpeg: string };

export type SharedFrame = ScreenFrame & { requestId: string; shareId: string; history?: ScreenFrame[] };

export const screenHistoryPolicy = { maximumSamples: 240, maximumBytes: 32_000_000, maximumUploadBytes: 12_000_000 } as const;

export function screenHistoryFrameAllowance(elapsedMs: number) {
  return Math.min(screenHistoryPolicy.maximumSamples, 4 + Math.floor(Math.max(0, elapsedMs) / 10_000));
}
