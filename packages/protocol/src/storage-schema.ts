/** Current persisted schema shared by packaging and storage compatibility boundaries. */
export const currentStorageSchema = 21;
export const minimumCheckpointStorageSchema = 11;
const minimumHomeTransferStorageSchema = 18;
export function supportsHomeStorageSchema(version: number): boolean {
  return Number.isSafeInteger(version) && version >= minimumHomeTransferStorageSchema && version <= currentStorageSchema;
}
