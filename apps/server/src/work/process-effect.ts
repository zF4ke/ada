import { liveShellEffect, liveShellEffectSql } from './shell-effect.ts';
import { liveJavaScriptEffect, liveJavaScriptEffectSql } from './javascript/effect.ts';

/** A yielded evaluation may continue its task while its active leases remain owned. */
export const liveProcessEffect: typeof liveShellEffect = attempt => liveShellEffect(attempt) || liveJavaScriptEffect(attempt);
export const liveProcessEffectSql = `(${liveShellEffectSql} OR ${liveJavaScriptEffectSql})`;
