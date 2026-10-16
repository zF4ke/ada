import { nativeBackgroundCheck } from './native-background-check.mjs';

process.exitCode = await nativeBackgroundCheck(['scripts/test-layout.mjs', '--task-thread', '--window-expand-only']);
