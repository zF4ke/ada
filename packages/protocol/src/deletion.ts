export type DeletionPreview = {
  roots: string[];
  fingerprint: string;
  records: number;
  tasks: number;
  replies: number;
  assets: number;
  applications?: number;
  schedules?: number;
};
export type DeletionRequest = Pick<DeletionPreview, 'roots' | 'fingerprint'> & { id: string };
export type DeletionResult = { id: string; complete: boolean; error?: string; affectedCheckpoints: string[] };
