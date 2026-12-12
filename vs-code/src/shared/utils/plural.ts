/** "1 file", "3 files"; `many` for irregular plurals ("match" → "matches"). */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
