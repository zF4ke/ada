export const destinations = ['conversation', 'tasks', 'toolkit', 'memory', 'devices', 'costs', 'recovery', 'settings'] as const;
export type Destination = typeof destinations[number];
export type NavigationState = { destination: Destination; revision: number; openTasks: number };
export type NavigationBridge = {
  state(): Promise<NavigationState>;
  select(destination: Destination): Promise<void>;
  focusMain(): Promise<void>;
  subscribe(listener: (state: NavigationState) => void): () => void;
};
