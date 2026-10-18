import { createHash } from 'node:crypto';
import type { parseModelRequest } from '../../apps/server/src/models/request.ts';
type ModelRequest = ReturnType<typeof parseModelRequest>;

/** Fixtures sharing the owner's model transport must never share native inference caches. */
export function evaluationRequest(request: ModelRequest, scope: string): ModelRequest {
  return { ...request, sessionId: `eval-${createHash('sha256').update(JSON.stringify([scope, request.sessionId ?? request.id])).digest('hex')}` };
}
