const running = new Set<string>();

export async function runLaunch(key: string, task: () => Promise<void>) {
  if (running.has(key)) return false;
  running.add(key);
  try {
    await task();
    return true;
  } finally {
    running.delete(key);
  }
}
