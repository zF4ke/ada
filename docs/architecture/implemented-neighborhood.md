# Memory neighborhood inspection

Source details include a Connections disclosure. It queries a bounded neighborhood from the canonical knowledge links, follows nodes, pages additional references, returns through navigation history, and reveals the selected record on demand. Narrow layouts use linked rows. No model call is required.

The endpoint is `GET /v1/knowledge/neighborhood` with a record identity, optional exact revision, and optional cursor. It returns the focus revision, labeled accessible nodes, stored reference roles and direction, and a continuation cursor. Current incoming references and outgoing references to exact historical evidence remain distinguishable. A citation to an old source does not silently move to the newest source revision. Deleted records and inaccessible derivatives are withheld.

The renderer does not infer relationships from placement, add weight from repeated inspection, or label a dense neighborhood as an ability. Supporting and challenging links have distinct line treatments. Group evidence and experience attribution are available in selected-record details.

Tests check paginated reference direction, historical citations after a source correction, inaccessible evidence, and absence of writes during inspection. Packaged Windows checks exercise node navigation, paging, disclosure size after asynchronous loading, narrow layout, and Escape. These checks also found and fixed a shared disclosure-height bug and focus loss after node navigation.

Memory also has an optional Explore connections disclosure. Connected search pages 20 labeled summaries at a time, with filters for candidate abilities, experiences and relationships. Selecting a result opens its bounded neighborhood. It does not load every original source or graph node into the renderer. Task context highlights selected revisions while retaining the same paged neighborhood controls.

Candidate ability details page supporting, challenging and member evidence. Experiences show their recorded attribution and the immutable task outcome linked at capture, rather than a later mutable task status. Shared members connect overlapping candidate abilities. This supports navigation between related practices without interpreting repeated exposure, density or shared membership as demonstrated competence. The UI states that qualification explicitly. Deleted evidence and inaccessible derivatives remain withheld.

`GET /v1/knowledge/search-connected` accepts query, kind and cursor. `GET /v1/knowledge/ability` accepts group identity and evidence cursor. Search pages cap at 40 summaries, ability pages at 12 evidence links, and shared-member overlap results at 12 groups. These bounds limit one response, not the total knowledge a person can inspect.

The [retrieval report](../research/2026-09-30-memory-retrieval.md) records response sizes and timings at 100, 1,000 and 10,000 sources. Candidate ability inspection is an evidence comparison, not an automatic competence ranking.
