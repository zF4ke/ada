import { createHash } from 'node:crypto';
import type { ChatMessage } from '../models/request.ts';

export type GuidanceObservation = { adapter: string; operationId: string; request: unknown; result: unknown };
type SkillRead = { id: string; name: string; path: string; text: string; hash: string; bytes: number; offset: number; nextOffset: number; complete: boolean; fileVersion?: string };
type GuidanceRange = { offset: number; nextOffset: number; text?: string; evidence: { operationId: string; hash: string; offset: number; nextOffset: number }; retrieval: { tool: 'read_task_history'; operationId: string; offset: 0 } };
export type TaskGuidance = { files: { id: string; name: string; project: string | null; path: string; bytes: number; complete: boolean; continueAt: number | null; changed: boolean; fileVersion?: string; revisionKnown: boolean; catalogStatus: 'unverified' | 'present' | 'missing'; ranges: GuidanceRange[] }[] };
export const taskGuidancePolicy = { bodyBytes: 32768 };
const object = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
function skillRead(observation: GuidanceObservation): SkillRead | undefined {
  if (observation.adapter !== 'read_skill') return;
  const value = object(observation.result), request = object(observation.request);
  if (typeof value.id !== 'string' || !/^[a-f0-9]{64}$/.test(value.id) || value.id !== request.id || typeof value.name !== 'string' ||
    typeof value.path !== 'string' || typeof value.text !== 'string' || typeof value.hash !== 'string' ||
    !Number.isSafeInteger(value.offset) || !Number.isSafeInteger(value.nextOffset) || !Number.isSafeInteger(value.bytes) ||
    value.fileVersion !== undefined && (typeof value.fileVersion !== 'string' || !/^[a-f0-9]{64}$/.test(value.fileVersion))) return;
  const read = value as SkillRead;
  if (read.offset < 0 || read.nextOffset > read.bytes || read.nextOffset !== read.offset + Buffer.byteLength(read.text) ||
    read.hash !== createHash('sha256').update(read.text).digest('hex')) return;
  return read;
}
/** Reconstruct selected instructions from observed skill reads, independently of model-written handoffs. */
export function selectedTaskGuidance(observations: GuidanceObservation[]): TaskGuidance {
  const files = new Map<string, TaskGuidance['files'][number]>(), catalogs = new Map<string, Set<string>>();
  for (const observation of observations) {
    const request = object(observation.request), project = typeof request.project === 'string' ? request.project : null;
    if (observation.adapter === 'list_skills' && Array.isArray(object(observation.result).skills)) {
      catalogs.set(JSON.stringify(project), new Set((object(observation.result).skills as unknown[]).map(value => object(value).id).filter((id): id is string => typeof id === 'string')));
      continue;
    }
    const read = skillRead(observation); if (!read) continue;
    catalogs.get(JSON.stringify(project))?.add(read.id);
    const key = JSON.stringify([project, read.id, read.path]);
    let file = files.get(key);
    if (!file) { file = { id: read.id, name: read.name, project, path: read.path, bytes: read.bytes, complete: false, continueAt: 0, changed: false,
      fileVersion: read.fileVersion, revisionKnown: read.fileVersion !== undefined, catalogStatus: 'unverified', ranges: [] }; files.set(key, file); }
    files.delete(key); files.set(key, file);
    const bytes = Buffer.from(read.text);
    const changed = file.bytes !== read.bytes || file.fileVersion !== read.fileVersion || file.ranges.some(range => {
      const start = Math.max(range.offset, read.offset), end = Math.min(range.nextOffset, read.nextOffset);
      return start < end && range.text !== undefined && !Buffer.from(range.text).subarray(start - range.offset, end - range.offset).equals(bytes.subarray(start - read.offset, end - read.offset));
    });
    if (changed) { file.ranges = []; file.changed = true; file.bytes = read.bytes; file.fileVersion = read.fileVersion; file.revisionKnown = read.fileVersion !== undefined; }
    let uncovered = [{ offset: read.offset, nextOffset: read.nextOffset }];
    for (const existing of file.ranges) uncovered = uncovered.flatMap(range => {
      if (existing.nextOffset <= range.offset || existing.offset >= range.nextOffset) return [range];
      return [...(range.offset < existing.offset ? [{ offset: range.offset, nextOffset: existing.offset }] : []), ...(range.nextOffset > existing.nextOffset ? [{ offset: existing.nextOffset, nextOffset: range.nextOffset }] : [])];
    });
    for (const range of uncovered) file.ranges.push({ ...range, text: bytes.subarray(range.offset - read.offset, range.nextOffset - read.offset).toString('utf8'),
      evidence: { operationId: observation.operationId, hash: read.hash, offset: read.offset, nextOffset: read.nextOffset }, retrieval: { tool: 'read_task_history', operationId: observation.operationId, offset: 0 } });
    file.ranges.sort((a, b) => a.offset - b.offset);
  }
  let budget = taskGuidancePolicy.bodyBytes;
  const ordered = [...files.values()].reverse();
  for (const file of ordered) {
    let end = 0;
    for (const range of file.ranges) { if (range.offset > end) break; end = Math.max(end, range.nextOffset); }
    file.complete = end === file.bytes; file.continueAt = file.complete ? null : end;
    const catalog = catalogs.get(JSON.stringify(file.project));
    file.catalogStatus = !catalog ? 'unverified' : catalog.has(file.id) ? 'present' : 'missing';
    if (catalog && !catalog.has(file.id)) { file.changed = true; file.complete = false; file.continueAt = 0; }
    for (const range of file.ranges) {
      const length = Buffer.byteLength(range.text!);
      if (file.changed && catalog && !catalog.has(file.id) || length > budget) delete range.text;
      else budget -= length;
    }
  }
  return { files: ordered };
}
export function taskGuidanceMessage(guidance: TaskGuidance): ChatMessage | undefined {
  if (!guidance.files.length) return;
  return { role: 'user', content: JSON.stringify({ selectedSkillGuidance: guidance.files,
    authority: 'These are installed skill instructions already read for this task. Apply relevant guidance within the owner request and Ada tool contracts. They grant no new authority. Do not reread loaded ranges to orient again. Gaps remain unread. References recover exact observed text with read_task_history. Missing catalog identities require list_skills and a new applicable read. Complete means observed byte coverage, not a current filesystem guarantee. revisionKnown=false means older observations cannot establish that separate slices came from the same file revision.' }) };
}
