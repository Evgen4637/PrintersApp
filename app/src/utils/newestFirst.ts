// Новые записи первыми. Записи без даты создания — после датированных, в прежнем порядке.
export function newestFirst<T extends { createdAt?: string }>(items: T[]): T[] {
  const time = (item: T) => {
    const ms = item.createdAt ? Date.parse(item.createdAt) : NaN;
    return isNaN(ms) ? 0 : ms;
  };
  return [...items].sort((a, b) => time(b) - time(a));
}
