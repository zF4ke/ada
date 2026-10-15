export type DeliveredArtifact = { taskId: string; path: string; hash: string; bytes: number; mediaType: string; base64: string; files?: { path: string; hash: string; bytes: number }[] };
