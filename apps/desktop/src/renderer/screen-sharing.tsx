import { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import type { FrameRequest, ScreenShare, ScreenSource } from '../../../../packages/protocol/src/screen-sharing.ts';
import { Icon, IconButton, InlineNotice, TextButton } from './design-system/components.tsx';
import { FrameHistory } from './frame-history.ts';
import { Panel } from './design-system/panel.tsx';
import './screen-sharing.css';

export function useScreenSharing(connected: boolean) {
  const [open, setOpen] = useState(false), [sources, setSources] = useState<ScreenSource[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const [share, setShare] = useState<ScreenShare | null>(null), [muted, setMuted] = useState(false);
  const [lastFrame, setLastFrame] = useState<{ src: string; at: string }>();
  const [query, setQuery] = useState('');
  const active = useRef<{ share: ScreenShare; stream: MediaStream; video: HTMLVideoElement; lifetime: AbortController; history: FrameHistory; sampleCallback?: number } | null>(null);
  const generation = useRef(0), selecting = useRef(false);
  const pendingShare = useRef<string | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  function stop(id?: string) {
    const current = active.current;
    if (id && current?.share.id !== id && pendingShare.current !== id) return;
    generation.current++;
    active.current = null;
    const stoppedId = current?.share.id ?? pendingShare.current; pendingShare.current = undefined;
    if (current) {
      current.lifetime.abort(); if (current.sampleCallback !== undefined) current.video.cancelVideoFrameCallback(current.sampleCallback); current.stream.getTracks().forEach(track => track.stop());
      current.video.pause(); current.video.srcObject = null; current.video.remove();
    }
    if (stoppedId) void window.ada.stopScreen(stoppedId).catch(() => undefined);
    setShare(null); setLastFrame(undefined); setMuted(false); setBusy(false);
  }
  async function capture(request: FrameRequest) {
    const current = active.current;
    if (!current || current.share.id !== request.shareId) return;
    const { stream, lifetime } = current;
    try {
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== 'live' || track.muted || !track.enabled) throw new Error('Unavailable');
      const frame = await window.ada.captureScreenFrame(request);
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(frame.jpeg), value => value.charCodeAt(0))], { type: 'image/jpeg' }));
      let signature: Uint8Array;
      let preview: string;
      try { signature = visualSignature(bitmap); preview = `data:image/jpeg;base64,${snapshot(bitmap, frame.presentedAt, 320).frame.jpeg}`; } finally { bitmap.close(); }
      if (track.muted || track.readyState !== 'live') throw new Error('Unavailable');
      if (active.current !== current || lifetime.signal.aborted) return;
      const history = request.includeHistory ? current.history.select(frame, signature) : [];
      await window.ada.sendScreenFrame({ ...frame, requestId: request.id, shareId: request.shareId, ...(history.length ? { history } : {}) });
      if (active.current === current && !lifetime.signal.aborted) setLastFrame({ src: preview, at: frame.presentedAt });
      if (request.includeHistory && active.current === current) current.history.acknowledge(frame.presentedAt);
    } catch {
      if (active.current === current) await window.ada.sendScreenFrame({ shareId: request.shareId, requestId: request.id, unavailable: true }).catch(() => undefined);
    }
  }
  useEffect(() => {
    const unsubscribe = window.ada.onScreenFrame(request => { void capture(request); });
    const ended = window.ada.onScreenEnded(id => { if (id) stop(id); });
    return () => { unsubscribe(); ended(); stop(); };
  }, []);
  async function list() {
    setOpen(true); setBusy(true); setError(undefined);
    try { setSources(await window.ada.screenSources()); }
    catch { setError('Could not list screens and windows. Try again.'); }
    finally { setBusy(false); }
  }
  async function select(source: ScreenSource) {
    if (selecting.current) return;
    selecting.current = true; stop(); setBusy(true); setError(undefined);
    const revision = generation.current;
    let selection: ScreenShare | undefined;
    try {
      selection = await window.ada.selectScreen(source.id);
      if (generation.current !== revision) { await window.ada.stopScreen(selection.id); return; }
      pendingShare.current = selection.id;
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 1 }, audio: false });
      if (generation.current !== revision || stream.getAudioTracks().length) { stream.getTracks().forEach(track => track.stop()); await window.ada.stopScreen(selection.id); return; }
      const video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = stream;
      video.className = 'screen-capture-video'; video.setAttribute('aria-hidden', 'true'); document.body.append(video);
      active.current = { share: selection, stream, video, lifetime: new AbortController(), history: new FrameHistory() };
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('No video');
      track.onended = () => stop(selection!.id);
      track.onmute = () => { if (active.current?.share.id === selection?.id) setMuted(true); };
      track.onunmute = () => { if (active.current?.share.id === selection?.id) setMuted(false); };
      await video.play();
      const current = active.current;
      const sample = () => {
        if (active.current !== current || current.lifetime.signal.aborted) return;
        if (!track.muted && track.readyState === 'live' && video.videoWidth && video.videoHeight) {
          const { frame, signature } = snapshot(video, new Date().toISOString(), 1280);
          current.history.add(frame, signature);
        }
        current.sampleCallback = video.requestVideoFrameCallback(sample);
      };
      await window.ada.screenReady(selection.id);
      if (active.current?.share.id !== selection.id) return;
      current.sampleCallback = video.requestVideoFrameCallback(sample);
      pendingShare.current = undefined;
      setShare(selection); setOpen(false); trigger.current?.focus();
    } catch (error) { console.error('Screen sharing failed', error); stop(); if (selection) void window.ada.stopScreen(selection.id).catch(() => undefined); setError('Could not share that source. Choose it again.'); }
    finally { selecting.current = false; setBusy(false); }
  }
  return {
    open,
    share,
    muted,
    lastFrame,
    toggle: () => { if (share || selecting.current) stop(); else if (open) setOpen(false); else if (connected && !busy) void list(); },
    stop,
    close: () => setOpen(false),
    control: <IconButton ref={trigger} icon="screen" label={share ? `Sharing ${share.name}` : 'Share screen or window'} aria-expanded={open} aria-pressed={Boolean(share)} disabled={!connected || busy} onClick={() => { if (open) setOpen(false); else void list(); }} />,
    panel: <>
      {share && <div className="screen-share-status" role="status"><span className="sharing-dot" aria-hidden="true" /><span>{muted ? 'Unavailable' : 'Sharing'} {share.name}</span><TextButton className="stop-sharing" icon="stop" onClick={() => stop()}>Stop sharing</TextButton></div>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      <AnimatePresence>{open && <Panel className="screen-share-panel" role="region" aria-label="Choose what to share" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); if (selecting.current) stop(); setOpen(false); trigger.current?.focus(); } }}>
        <div className="screen-share-content"><div className="screen-share-heading"><h2>Share with Ada</h2><IconButton icon="close" label="Close screen picker" onClick={() => { if (selecting.current) stop(); setOpen(false); trigger.current?.focus(); }} /></div>
          <p>Choose a screen or window. No audio.</p>
          <input className="screen-source-search" aria-label="Find a screen or window" placeholder="Find a window…" value={query} onChange={event => setQuery(event.target.value)} />
          {busy && <div className="share-preparing" role="status"><span className="sharing-dot" aria-hidden="true" />{selecting.current ? 'Preparing screen sharing…' : 'Finding windows…'}</div>}
          <div className="screen-source-grid">{sources.filter(source => source.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(source => <button className="screen-source" key={source.id} disabled={busy} onClick={() => { void select(source); }}>
            <img src={source.thumbnail} alt="" /><span><Icon name={source.kind === 'screen' ? 'screen' : 'window'} />{source.name}</span>
          </button>)}</div>
          {!busy && !sources.some(source => source.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) && <p>{query ? 'No matching windows.' : 'No sources available.'}</p>}
        </div>
      </Panel>}</AnimatePresence>
    </>,
  };
}

function snapshot(video: HTMLVideoElement | ImageBitmap, presentedAt: string, edge: number) {
  const width = video instanceof HTMLVideoElement ? video.videoWidth : video.width, height = video instanceof HTMLVideoElement ? video.videoHeight : video.height;
  const canvas = document.createElement('canvas'), scale = Math.min(1, edge / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
  const jpeg = canvas.toDataURL('image/jpeg', edge === 1280 ? .8 : .88).split(',')[1]!;
  return { signature: visualSignature(video), frame: { presentedAt, encodedAt: new Date().toISOString(), width: canvas.width, height: canvas.height, jpeg } };
}
function visualSignature(video: HTMLVideoElement | ImageBitmap) {
  const small = document.createElement('canvas'); small.width = 64; small.height = 36;
  const context = small.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(video, 0, 0, small.width, small.height);
  const rgba = context.getImageData(0, 0, small.width, small.height).data, signature = new Uint8Array(small.width * small.height);
  for (let i = 0; i < signature.length; i++) signature[i] = Math.round(.299 * rgba[i * 4]! + .587 * rgba[i * 4 + 1]! + .114 * rgba[i * 4 + 2]!);
  return signature;
}
