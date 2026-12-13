export interface WorkerSupervisor {
  register(pid: number): Promise<void>;
  retire(pid: number): void;
}

export type SendMessage = (message: object, done: (error: Error | null) => void) => boolean;
