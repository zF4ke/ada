/** Render through the owner's product browser; never launch a parallel automation browser. */
window.atlasResult = { status: 'idle' };
if (new URLSearchParams(location.search).has('export')) {
  window.atlasResult = { status: 'rendering' };
  (async () => {
    const banners = location.pathname === '/banners';
    const panels = await (await fetch(banners ? '/banner-manifest' : '/manifest')).json();
    const results = [];
    const stage = document.createElement('div');
    stage.style.cssText = 'position:absolute;left:0;top:0;width:960px;visibility:hidden';
    document.body.append(stage);
    for (const panel of panels) {
      const width = panel.width ?? 960, height = panel.height ?? 600;
      const source = await (await fetch(banners ? `/banners/${panel.slug}.svg` : `/svg/${panel.slug}.svg`, {cache:'no-store'})).text();
      const sourceHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)))).map(value=>value.toString(16).padStart(2,'0')).join('');
      stage.innerHTML = source;
      const svg = stage.querySelector('svg');
      const errors = [];
      for (const text of svg.querySelectorAll('text')) {
        const box = text.getBBox();
        if (box.x < 0 || box.y < 0 || box.x + box.width > width || box.y + box.height > height) errors.push(`Canvas overflow: ${text.textContent}`);
        const node = text.closest('[data-bounds]');
        if (node) {
          const [x,y,w,h] = node.dataset.bounds.split(',').map(Number);
          if (box.x < x-1 || box.y < y-1 || box.x+box.width > x+w+1 || box.y+box.height > y+h+1) errors.push(`Node overflow: ${text.textContent}`);
        }
      }
      const image = new Image();
      image.src = URL.createObjectURL(new Blob([source], {type:'image/svg+xml'}));
      await image.decode();
      const canvas = document.createElement('canvas'); canvas.width=width*2; canvas.height=height*2;
      canvas.getContext('2d').drawImage(image,0,0,width*2,height*2);
      URL.revokeObjectURL(image.src);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!(await fetch(banners ? `/export-banner/${panel.slug}` : `/export/${panel.slug}`, {method:'POST',body:blob})).ok) throw Error('Export failed');
      results.push({slug:panel.slug,sourceHash,nodes:svg.querySelectorAll('[data-node]').length,errors});
    }
    stage.remove();
    const report = {status:'complete',figures:results.length,errors:results.flatMap(result=>result.errors.map(error=>`${result.slug}: ${error}`)),results};
    await fetch(banners ? '/banner-report' : '/report',{method:'POST',body:JSON.stringify(report,null,2)});
    window.atlasResult=report;
  })().catch(error=>window.atlasResult={status:'failed',error:String(error)});
}
