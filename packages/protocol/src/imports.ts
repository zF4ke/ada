export type SourceImport = {
  id: string; taskId: string; path: string; namespace: string;
  bytes: number; offset: number; sources: number; complete: boolean;
};
export type SourceImports = { imports: SourceImport[]; nextCursor: number | null };
