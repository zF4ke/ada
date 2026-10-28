export type ReminderCard = { id: string; text: string; dueAt: string };
export type ReminderPopupBridge = {
  cards(): Promise<ReminderCard[]>;
  open(id: string): Promise<void>;
  dismiss(id: string): Promise<void>;
  /** Reports the rendered content height so the native window fits its cards. */
  resize(height: number): Promise<void>;
  subscribe(listener: (cards: ReminderCard[]) => void): () => void;
};
