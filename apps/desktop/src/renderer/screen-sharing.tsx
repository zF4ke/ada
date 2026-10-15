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
  const [frames, setFrames] = useState<{ src: string; at: string; sent: boolean }[]>([]);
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
    setShare(null); setFrames([]); setMuted(false); setBusy(false);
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
      try { signature = visualSignature(bitmap); } finally { bitmap.close(); }
      if (track.muted || track.readyState !== 'live') throw new Error('Unavailable');
      if (active.current !== current || lifetime.signal.aborted) return;
      const history = request.includeHistory ? current.history.select(frame, signature, request.historyFrames ?? 3, request.historyFrames === undefined ? Date.parse(frame.presentedAt) - 60000 : undefined) : [];
      await window.ada.sendScreenFrame({ ...frame, requestId: request.id, shareId: request.shareId, ...(history.length ? { history } : {}) });
      if (active.current === current && !lifetime.signal.aborted) {
        current.history.add(frame, signature, true);
        current.history.acknowledge(frame.presentedAt, [...history, frame]);
        setFrames(current.history.timeline());
      }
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
      const sample = async () => {
        if (active.current !== current || current.lifetime.signal.aborted) return;
        if (!track.muted && track.readyState === 'live' && video.videoWidth && video.videoHeight) {
          const signature = visualSignature(video);
          if (current.history.changed(signature)) {
            try {
              const { frame } = await snapshot(video, new Date().toISOString(), 1280, signature);
              if (active.current !== current || current.lifetime.signal.aborted) return;
              if (current.history.add(frame, signature)) setFrames(current.history.timeline());
            } catch { if (active.current === current && !current.lifetime.signal.aborted) setError('Could not collect screen history. A fresh frame can still be requested.'); }
          }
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
    frames,
    error,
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

async function snapshot(video: HTMLVideoElement | ImageBitmap, presentedAt: string, edge: number, signature?: Uint8Array) {
  const width = video instanceof HTMLVideoElement ? video.videoWidth : video.width, height = video instanceof HTMLVideoElement ? video.videoHeight : video.height;
  const scale = Math.min(1, edge / Math.max(width, height)), canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: edge === 1280 ? .8 : .88 });
  const jpeg = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]!); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
  return { signature: signature ?? visualSignature(video), frame: { presentedAt, encodedAt: new Date().toISOString(), width: canvas.width, height: canvas.height, jpeg } };
}
function visualSignature(video: HTMLVideoElement | ImageBitmap) {
  const small = document.createElement('canvas'); small.width = 64; small.height = 36;
  const context = small.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(video, 0, 0, small.width, small.height);
  const rgba = context.getImageData(0, 0, small.width, small.height).data, signature = new Uint8Array(small.width * small.height * 3);
  for (let i = 0; i < small.width * small.height; i++) { signature[i * 3] = rgba[i * 4]!; signature[i * 3 + 1] = rgba[i * 4 + 1]!; signature[i * 3 + 2] = rgba[i * 4 + 2]!; }
  return signature;
}
