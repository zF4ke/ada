import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { ReminderCard, ReminderPopupBridge } from '../../../../packages/protocol/src/reminder-popup.ts';
import { IconButton, TextButton } from './design-system/components.tsx';
import adaLogo from '../../assets/ada.svg';
import './reminder-popup.css';

declare global { interface Window { adaReminders: ReminderPopupBridge } }

const spring = { type: 'spring', stiffness: 440, damping: 34 } as const;
const time = (value: string) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Corner reminders. Each card leaves after its countdown, which pauses while the pointer is over it. */
export function ReminderPopups() {
  const [cards, setCards] = useState<ReminderCard[]>([]);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let received = false;
    const unsubscribe = window.adaReminders.subscribe(next => { received = true; setCards(next); });
    void window.adaReminders.cards().then(next => { if (!received) setCards(next); });
    return unsubscribe;
  }, []);
  useLayoutEffect(() => {
    const element = root.current!;
    const report = () => { void window.adaReminders.resize(cards.length ? element.getBoundingClientRect().height : 0); };
    const observer = new ResizeObserver(report);
    observer.observe(element); report();
    return () => observer.disconnect();
  }, [cards.length]);
  return <div className="reminder-popups" ref={root}>
    <AnimatePresence initial={false}>
      {cards.map(card => <motion.article key={card.id} className="reminder-card" aria-label="Ada reminder" layout
        initial={{ opacity: 0, y: 12, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: .98, transition: { duration: .12 } }} transition={spring}>
        <header>
          <img src={adaLogo} alt="" draggable={false} />
          <strong>Reminder</strong>
          <time dateTime={card.dueAt}>{time(card.dueAt)}</time>
          <IconButton icon="close" label="Dismiss reminder" onClick={() => void window.adaReminders.dismiss(card.id)} />
        </header>
        <p>{card.text}</p>
        <TextButton className="reminder-open" onClick={() => void window.adaReminders.open(card.id)}>Open in Ada</TextButton>
        <span className="reminder-countdown" aria-hidden="true" onAnimationEnd={() => void window.adaReminders.dismiss(card.id)} />
      </motion.article>)}
    </AnimatePresence>
  </div>;
}
