import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { ModelState } from '../../../../packages/protocol/src/models.ts';
import { isCodexModel } from '../../../../packages/protocol/src/models.ts';
import { Icon, InlineNotice, TextButton, type IconName } from './design-system/components.tsx';
import { BrandIcon } from './design-system/brand-icon.tsx';
import { ConnectionStatus } from './connection-status.tsx';
import { ProviderKeyForm } from './provider-key-form.tsx';
import { WebSearchSettings } from './web-search-settings.tsx';
import { IntelligenceSettings } from './intelligence-settings.tsx';
import { mutateModelConfiguration } from './model-configuration-mutations.ts';
import adaLogo from '../../assets/ada.svg';
import './onboarding.css';

type Step = 'welcome' | 'models' | 'extras' | 'done';
const steps: Step[] = ['welcome', 'models', 'extras', 'done'];
const spring = { type: 'spring', stiffness: 420, damping: 36 } as const;

/** A modelless start leaves Ada unable to answer, so first run walks through one connection. */
export function needsOnboarding(state?: ModelState) {
  const connections = state?.connections;
  return Boolean(state && !(connections?.openrouter || connections?.codex || connections?.local || connections?.zen));
}

function link(url: string) { return (event: React.MouseEvent) => { event.preventDefault(); void window.ada.openExternalLink(url); }; }

/** A connection option. The whole card stays visible; its action sits inside it. */
function Choice({ icon, brand, title, detail, connected, children }: { icon?: IconName; brand?: string; title: string; detail: ReactNode; connected: boolean; children?: ReactNode }) {
  return <section className="onboarding-choice" data-connected={connected} aria-label={title}>
    <div className="onboarding-choice-heading">
      <span className="onboarding-choice-mark">{brand ? <BrandIcon brand={brand} compact /> : icon && <Icon name={icon} />}</span>
      <h3>{title}</h3><ConnectionStatus connected={connected} />
    </div>
    <p>{detail}</p>
    {children}
  </section>;
}

export function Onboarding({ shortcut, onFinish }: { shortcut?: string; onFinish(): Promise<void> }) {
  const [step, setStep] = useState<Step>('welcome'), [direction, setDirection] = useState(1);
  const [state, setState] = useState<ModelState>(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null), reduced = useReducedMotion();
  useEffect(() => { void window.ada.models().then(setState).catch(() => setError('Ada could not read its model settings yet. You can still continue.')); }, []);
  // Report the content height so the native window fits the current step.
  useLayoutEffect(() => {
    // Measure the content, not the scrolling frame, so short steps shrink the window again.
    const element = root.current, inner = content.current; if (!element || !inner) return;
    const fit = () => { const style = getComputedStyle(element); void window.ada.fitContent(Math.ceil(inner.getBoundingClientRect().height + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)), Boolean(reduced), `onboarding/${step}`).catch(() => {}); };
    const observer = new ResizeObserver(fit); observer.observe(inner); fit();
    return () => observer.disconnect();
  }, [step, reduced]);
  const go = (next: Step) => { setDirection(steps.indexOf(next) >= steps.indexOf(step) ? 1 : -1); setError(''); setStep(next); };
  const action = async (work: () => Promise<void>) => { setBusy(true); setError(''); try { await work(); } catch { setError('That did not work. Check the key and try again.'); } finally { setBusy(false); } };
  const connections = state?.connections;
  const connected = Boolean(connections?.openrouter || connections?.codex || connections?.local);
  async function finish() {
    setBusy(true);
    try {
      // With only the ChatGPT subscription connected, start on one of its models instead of free OpenRouter routing.
      const codex = state?.catalog.find(entry => isCodexModel(entry.id) && entry.endpoints.length);
      if (codex && !connections?.openrouter && !isCodexModel(state!.configuration.selected)) await mutateModelConfiguration(configuration => ({ ...configuration, selected: codex.id,
        routes: configuration.routes.some(route => route.model === codex.id) ? configuration.routes : [...configuration.routes, { model: codex.id, providers: ['codex'], charging: 'subscription' }] }));
      await onFinish();
    } catch { setError('Setup could not be saved. Try again.'); setBusy(false); }
  }
  const index = steps.indexOf(step);
  return <div className="onboarding" ref={root}><div className="onboarding-content" ref={content}>
    <div className="onboarding-progress" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={index + 1}>
      {steps.map((item, position) => <span key={item} data-done={position <= index} />)}
    </div>
    <AnimatePresence mode="wait" initial={false} custom={direction}>
      <motion.div key={step} className="onboarding-step" custom={direction}
        initial={{ opacity: 0, x: reduced ? 0 : 24 * direction }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: reduced ? 0 : -24 * direction, transition: { duration: .12 } }} transition={spring}>
        {step === 'welcome' && <>
          <img className="onboarding-logo" src={adaLogo} alt="" draggable={false} />
          <h2>Welcome to Ada</h2>
          <p className="onboarding-lead">Ada lives on your desktop. She remembers what matters, works on tasks in the background and answers with the AI models you choose.</p>
          <ul className="onboarding-points">
            <li><Icon name="conversation" /><span>Ask anything from the message box. Press <kbd>{(shortcut ?? 'Control+Shift+Space').replace('Control', 'Ctrl')}</kbd> to open Ada from anywhere.</span></li>
            <li><Icon name="tasks" /><span>Longer work runs as tasks you can pause, stop or follow.</span></li>
            <li><Icon name="connections" /><span>Memory keeps notes and sources, and you can review or delete them.</span></li>
          </ul>
          <div className="onboarding-actions"><span /><button className="onboarding-primary" autoFocus onClick={() => go('models')}>Get started<Icon name="arrow" /></button></div>
        </>}
        {step === 'models' && <>
          <h2>Connect a model</h2>
          <p className="onboarding-lead">Ada needs at least one AI model. Pick whichever you already have; you can add more later in Settings.</p>
          <Choice brand="openai" title="ChatGPT subscription" connected={Boolean(connections?.codex)}
            detail={<>Uses your ChatGPT plan through the Codex app, with no API key. Install <a href="https://developers.openai.com/codex" onClick={link('https://developers.openai.com/codex')}>Codex</a>, sign in, then check again.</>}>
            <TextButton icon="refresh" disabled={busy} onClick={() => void action(async () => setState(await window.ada.models(true)))}>Check again</TextButton>
          </Choice>
          <Choice brand="openrouter" title="OpenRouter" connected={Boolean(connections?.openrouter)}
            detail={<>One key for hundreds of models, including free ones. Create a key at <a href="https://openrouter.ai/keys" onClick={link('https://openrouter.ai/keys')}>openrouter.ai/keys</a>.</>}>
            <ProviderKeyForm provider="OpenRouter" configured={Boolean(connections?.openrouter)} busy={busy} action={action} save={async key => setState(await window.ada.connectOpenRouter(key))} />
          </Choice>
          <Choice icon="laptop" title="Local model" connected={Boolean(connections?.local)}
            detail="Runs on this PC with LM Studio, free and private. Load a model in LM Studio, then set it up in Settings > Local models." />
          {error && <InlineNotice tone="warning">{error}</InlineNotice>}
          <div className="onboarding-actions"><TextButton onClick={() => go('welcome')}>Back</TextButton>
            <button className="onboarding-primary" disabled={busy} onClick={() => go('extras')}>{connected ? 'Continue' : 'Skip for now'}<Icon name="arrow" /></button></div>
        </>}
        {step === 'extras' && <>
          <h2>Optional extras</h2>
          <p className="onboarding-lead">These make answers better. Both are free to start and can wait until later.</p>
          <div className="onboarding-extra"><WebSearchSettings inline /><p className="setting-detail">Lets Ada search the web. Get a key at <a href="https://serper.dev" onClick={link('https://serper.dev')}>serper.dev</a>.</p></div>
          <div className="onboarding-extra"><IntelligenceSettings /></div>
          <div className="onboarding-actions"><TextButton onClick={() => go('models')}>Back</TextButton>
            <button className="onboarding-primary" onClick={() => go('done')}>Continue<Icon name="arrow" /></button></div>
        </>}
        {step === 'done' && <>
          <span className="onboarding-check" aria-hidden="true"><Icon name="check" /></span>
          <h2>{connected ? 'You’re all set' : 'Almost there'}</h2>
          <p className="onboarding-lead">{connected ? 'Say hello in the message box, or ask Ada to start a task.' : 'Ada can’t answer until a model is connected. Open Settings > AI providers when you’re ready.'}</p>
          <ul className="onboarding-points">
            <li><Icon name="model" /><span>Switch models from the button under the message box.</span></li>
            <li><Icon name="pin" /><span>Pin Ada to keep her above other windows.</span></li>
            <li><Icon name="settings" /><span>Keys, sounds and shortcuts live in Settings.</span></li>
          </ul>
          {error && <InlineNotice tone="danger">{error}</InlineNotice>}
          <div className="onboarding-actions"><TextButton onClick={() => go('extras')}>Back</TextButton>
            <button className="onboarding-primary" autoFocus disabled={busy} onClick={() => void finish()}>Start using Ada<Icon name="arrow" /></button></div>
        </>}
      </motion.div>
    </AnimatePresence>
  </div></div>;
}
