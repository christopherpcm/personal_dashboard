/** Absolute, shareable deep link to a task: `<origin>/task/<id>`. */
export function taskDeepLink(taskId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/task/${taskId}`;
}
