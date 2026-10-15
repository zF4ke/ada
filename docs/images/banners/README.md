# Ada chapter banners

Original chapter artwork for the current docs and manual. Use a banner once at a chapter or landing-page boundary, beside a normal text heading. The artwork contains no title, so the heading stays selectable and accessible.

| Asset | Subject |
| --- | --- |
| `welcome` | Starting a conversation with Ada |
| `memory` | Sources and their evidence connections |
| `tasks` | Durable progress toward an observed result |
| `tools` | Files, commands and app interaction |
| `quality` | Layered checks before adoption |

SVGs are 1440 by 240 pixels. PNGs are 2880 by 480 pixels. Keep their aspect ratio and avoid cropping more than 80 source pixels from either side. Their near-black canvas and gray/aqua palette match the product.

Rebuild with `python scripts/build-chapter-banners.py`. Start `node scripts/render-system-maps.mjs`, then open `http://127.0.0.1:5135/banners?export=1` in the product browser to render all PNGs. Export metadata is written to `artifacts/atlas/banners.json`. Inspect the images after changing the artwork.
