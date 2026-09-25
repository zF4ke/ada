# Memory neighborhood inspection

Source details now includes a Connections disclosure. It queries a bounded neighborhood from the canonical knowledge links, follows nodes, pages additional references, returns through navigation history, and reveals the selected record on demand. Narrow layouts use linked rows. No model call is required.

The endpoint is `GET /v1/knowledge/neighborhood` with a record identity, optional exact revision, and optional cursor. It returns the focus revision, labeled accessible nodes, stored reference roles and direction, and a continuation cursor. Current incoming references and outgoing references to exact historical evidence remain distinguishable. A citation to an old source does not silently move to the newest source revision. Deleted records and inaccessible derivatives are withheld.

The renderer does not infer relationships from placement, add weight from repeated inspection, or label a dense neighborhood as an ability. Supporting and challenging links have distinct line treatments. Group evidence and experience attribution are available in selected-record details.

Tests check paginated reference direction, historical citations after a source correction, inaccessible evidence, and absence of writes during inspection. Packaged Windows checks exercise node navigation, paging, disclosure size after asynchronous loading, narrow layout, and Escape. These checks also found and fixed a shared disclosure-height bug and focus loss after node navigation.

This is a focused reference inspector. Global graph search, activation overlays, overlapping cluster layout, and comparisons of demonstrated abilities remain unfinished. The presentation diagrams are a separate final deliverable.
