export type ScreenShare = { id: string; name: string; kind: 'screen' | 'window'; startedAt: string };
export type ScreenSource = { id: string; name: string; kind: 'screen' | 'window'; thumbnail: string };
export type FrameRequest = { id: string; shareId: string; requestedAt: string };
export type SharedFrame = { requestId: string; shareId: string; presentedAt: string; encodedAt: string; width: number; height: number; jpeg: string };
