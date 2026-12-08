import { AsyncLocalStorage } from "node:async_hooks";

interface Task { name: string; deadline: number; failure?: Error }
const tasks = new AsyncLocalStorage<Task>();
const LIMIT = 4;
let active = 0;
const waiting: (() => void)[] = [];

export class LLMRequestError extends Error {
  constructor(message: string, public readonly status?: number, public readonly retryAfterMs = 0) {
    super(message);
    this.name = "LLMRequestError";
  }
}

export async function withLLMBudget<T>(name: string, work: () => Promise<T>, budgetMs = 180_000): Promise<T> {
  const existing = tasks.getStore();
  if (existing) return work();
  const task: Task = { name, deadline: performance.now() + budgetMs };
  return tasks.run(task, async () => {
    const result = await work();
    if (task.failure) throw task.failure;
    return result;
  });
}

export function remainingLLMTime(): number {
  const task = tasks.getStore();
  if (task?.failure) throw task.failure;
  const remaining = task ? task.deadline - performance.now() : 180_000;
  if (remaining <= 0) throw new LLMRequestError("The model task exhausted its time budget");
  return remaining;
}

export function failLLMTask(error: Error): void {
  const task = tasks.getStore();
  if (task) task.failure = error;
}

export async function acquireLLMSlot(): Promise<() => void> {
  remainingLLMTime();
  if (active >= LIMIT) {
    await new Promise<void>((resolve, reject) => {
      const wake = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        const index = waiting.indexOf(wake);
        if (index >= 0) waiting.splice(index, 1);
        reject(new LLMRequestError("The model task timed out waiting for a request slot"));
      }, remainingLLMTime());
      waiting.push(wake);
    });
  } else active += 1;
  try { remainingLLMTime(); }
  catch (error) { releaseSlot(); throw error; }
  return releaseSlot;
}

function releaseSlot(): void {
  const next = waiting.shift();
  if (next) next();
  else active -= 1;
}

export function logLLMCall(entry: object): void {
  console.log(`[llm] ${JSON.stringify({ task: tasks.getStore()?.name ?? "unscoped", ...entry })}`);
}
