type MountedStyles = { references: number; links: HTMLLinkElement[]; urls: string[]; ready: Promise<void> };
const mounted = new Map<string, MountedStyles>();

/** Only compiled, inventoried CSS enters the main renderer. Its lifetime follows the enabled view. */
export function mountPluginStyles(digest: string, styles: string[]) {
  if (styles.reduce((bytes, text) => bytes + new TextEncoder().encode(text).byteLength, 0) > 4 * 1024 * 1024) throw new Error('The plugin styles exceed the supported size.');
  let entry = mounted.get(digest);
  if (!entry) {
    const links: HTMLLinkElement[] = [], urls: string[] = [];
    const loading = styles.map(text => new Promise<void>((accept, reject) => {
      // Retained plugins may bundle an older copy of shared controls. Host rules keep priority.
      const link = document.createElement('link'), url = URL.createObjectURL(new Blob([`@layer ada-plugin {\n${text}\n}`], { type: 'text/css' }));
      link.rel = 'stylesheet'; link.href = url; link.dataset.pluginStyle = digest;
      link.onload = () => accept(); link.onerror = () => reject(new Error('The plugin styles could not load.'));
      links.push(link); urls.push(url); document.head.append(link);
    }));
    entry = { references: 0, links, urls, ready: Promise.all(loading).then(() => undefined) }; mounted.set(digest, entry);
  }
  entry.references++;
  let released = false;
  return { ready: entry.ready, release() {
    if (released) return; released = true;
    const current = mounted.get(digest);
    if (!current || --current.references > 0) return;
    for (const link of current.links) link.remove();
    for (const url of current.urls) URL.revokeObjectURL(url);
    mounted.delete(digest);
  } };
}
