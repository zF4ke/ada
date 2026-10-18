export type MergePreparationProgress = {
  stage: 'review' | 'verify-source' | 'copy-source' | 'verify-copy' | 'runtime' | 'workspace' | 'task';
  label: string;
  percent?: number;
  completed?: number;
  total?: number;
};
export type ReportMergeProgress = (progress: MergePreparationProgress) => void;

/** Coalesce file updates without hiding stage changes or completion. */
export function mergeProgressReporter(send: ReportMergeProgress): ReportMergeProgress {
  let last: MergePreparationProgress | undefined, at = 0;
  return progress => {
    const now = Date.now();
    if (last?.stage === progress.stage && last.label === progress.label && now - at < 100 && progress.percent !== 100) return;
    last = progress; at = now; send(progress);
  };
}
