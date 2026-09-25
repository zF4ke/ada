import type { BuildIdentity } from '../../../packages/protocol/src/recovery.ts';

declare const __ADA_BUILD__: BuildIdentity;
/** Embedded by the build, so packaged runtimes do not depend on a Git checkout. */
export const buildIdentity: BuildIdentity = __ADA_BUILD__;
