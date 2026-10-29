import { createHash } from 'node:crypto';
import { embeddingLimits, embeddingTokenizer, embeddingTokens } from '../models/embedding-input.ts';

export const segmentationPolicy = { version: 'structure-v1', tokenizer: embeddingTokenizer, representation: 'typed-record-v1',
  target: 800, overlap: 80, maximum: embeddingLimits.inputTokens, normalization: 'none', prefixes: 'none' } as const;
export const segmentRepresentation = JSON.stringify(segmentationPolicy);
export type TextSegment = { ordinal: number; start: number; end: number; tokens: number; inputHash: string; text: string };
type Range = { start: number; end: number; section: number };
/** Generous characters-per-token bound. Longer spans exceed the token limit in practice and are split instead of counted. */
const countableCharacters = 16;

function boundary(text: string, offset: number) {
  return offset > 0 && offset < text.length && /[\uDC00-\uDFFF]/.test(text[offset]!) && /[\uD800-\uDBFF]/.test(text[offset - 1]!) ? offset - 1 : offset;
}

/** Structural boundaries describe slices of the original string; no reconstruction or trimming. */
function blocks(text: string): Range[] {
  const result: Range[] = []; let start = 0, section = 0, fence: { character: string; size: number } | undefined;
  const flush = (end: number) => { if (end > start) result.push({ start, end, section }); start = end; };
  for (const match of text.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    const line = match[0]; if (!line) continue;
    const from = match.index!, end = from + line.length;
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.[0] === fence.character && marker.length >= fence.size) { fence = undefined; flush(end); }
      continue;
    }
    if (marker) { flush(from); fence = { character: marker[0]!, size: marker.length }; continue; }
    if (/^\s{0,3}#{1,6}\s/.test(line)) { flush(from); section++; }
    if (!line.trim()) flush(end);
  }
  flush(text.length); return result;
}

/** Coverage includes every UTF-16 unit; overlapping spans never create new source evidence. */
export function segmentText(text: string, policy: { target: number; overlap: number; maximum: number } = segmentationPolicy): TextSegment[] {
  if (![policy.target, policy.overlap, policy.maximum].every(Number.isSafeInteger) || policy.target < 1 || policy.overlap < 0 || policy.overlap >= policy.target ||
    policy.maximum < policy.target || policy.maximum > embeddingLimits.inputTokens) throw new Error('Invalid segmentation policy.');
  if (!text.isWellFormed()) embeddingTokens(text); // Retain and report malformed source rather than replacing its bytes.
  if (!text) return [];
  const cores: Range[] = [];
  // The tokenizer overflows the stack on very long strings. A span far longer than any limit
  // is split by the windowed path below, which only tokenizes a few thousand characters at once.
  const countable = (start: number, end: number, tokens: number) => end - start <= tokens * countableCharacters;
  for (const block of blocks(text)) {
    const previous = cores.at(-1);
    if (previous && previous.section === block.section && countable(previous.start, block.end, policy.target) && embeddingTokens(text.slice(previous.start, block.end)) <= policy.target) {
      previous.end = block.end; continue;
    }
    if (countable(block.start, block.end, policy.maximum) && embeddingTokens(text.slice(block.start, block.end)) <= policy.maximum) { cores.push(block); continue; }
    let start = block.start;
    while (start < block.end) {
      let end = boundary(text, Math.min(block.end, start + policy.target * 4));
      if (end <= start) end = start + (text.codePointAt(start)! > 0xffff ? 2 : 1);
      while (embeddingTokens(text.slice(start, end)) > policy.target) {
        const next = boundary(text, start + Math.floor((end - start) / 2));
        if (next <= start) {
          if (embeddingTokens(text.slice(start, end)) > policy.maximum) throw new Error('A source character exceeds the embedding limit.');
          break;
        }
        end = next;
      }
      // Prefer a nearby exact sentence/line boundary, without relying on monotonic BPE counts.
      if (end < block.end) {
        const tail = text.slice(start, end), breaks = [...tail.matchAll(/(?:[.!?]\s+|\r\n|\n|\r)/g)];
        const last = breaks.at(-1);
        if (last && last.index! + last[0].length > tail.length / 2) end = start + last.index! + last[0].length;
      }
      // Shortening can change tokenization, so validate the final exact range as well.
      while (embeddingTokens(text.slice(start, end)) > policy.maximum) {
        const next = boundary(text, start + Math.floor((end - start) / 2));
        if (next <= start) throw new Error('A source character exceeds the embedding limit.');
        end = next;
      }
      cores.push({ start, end, section: block.section }); start = end;
    }
  }
  return cores.map((core, ordinal) => {
    let start = core.start;
    const previous = cores[ordinal - 1];
    if (previous && previous.section === core.section && policy.overlap) {
      start = boundary(text, Math.max(previous.start + (text.codePointAt(previous.start)! > 0xffff ? 2 : 1), core.start - policy.overlap * 4));
      while (start < core.start && (embeddingTokens(text.slice(start, core.start)) > policy.overlap || embeddingTokens(text.slice(start, core.end)) > policy.maximum)) {
        const next = boundary(text, start + Math.ceil((core.start - start) / 2));
        start = next > start ? next : core.start;
      }
    }
    const value = text.slice(start, core.end);
    return { ordinal, start, end: core.end, tokens: embeddingTokens(value), inputHash: createHash('sha256').update(value).digest('hex'), text: value };
  });
}

export function packSegments(segments: TextSegment[], maximumInputs = 100) {
  if (!Number.isSafeInteger(maximumInputs) || maximumInputs < 1 || maximumInputs > embeddingLimits.inputs) throw new Error('Invalid embedding batch size.');
  const batches: TextSegment[][] = []; let batch: TextSegment[] = [], tokens = 0;
  for (const segment of segments) {
    if (!segment.tokens || segment.tokens > embeddingLimits.inputTokens) throw new Error('Invalid segment token count.');
    if (batch.length >= maximumInputs || tokens + segment.tokens > embeddingLimits.batchTokens) { batches.push(batch); batch = []; tokens = 0; }
    batch.push(segment); tokens += segment.tokens;
  }
  if (batch.length) batches.push(batch);
  return batches;
}
