import { createHash } from 'node:crypto';
/** Stable ownership survives loss of the in-memory client without replaying its calls. */
export function mcpProcessIdentity(taskId: string, serverId: string) {
  const hash=createHash('sha256').update('Ada/MCP/task-server/v1\0').update(taskId).update('\0').update(serverId).digest('hex').slice(0,32);
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-${hash.slice(12,16)}-${hash.slice(16,20)}-${hash.slice(20)}`;
}
