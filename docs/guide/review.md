# Review a change

Review the owner's requested result first. Then inspect the code that produces it.

## Questions to answer

- Does the result meet the full request and later corrections?
- Are responsibilities separated behind useful interfaces?
- Can rejected tools, interruption and stale context recover correctly?
- Do tests judge the result rather than mirror implementation details?
- Has the running UI or artifact been inspected where appearance matters?
- Does the package include current adopted source and preserve retained data?

Use the [quality standard](../quality.md) for failure cases and evidence. Follow [Versioning](../versioning.md) when a change affects a workflow or contract.

## Report useful findings

Name the concrete trigger, resulting behavior and responsible code. Explain the consequence and how to reproduce it. Separate a verified defect from a design concern or untested limit.

After a fix, retain a regression at the level where the bug occurred. A fake callback returning success would not catch an authorization failure in the real persistence code.
