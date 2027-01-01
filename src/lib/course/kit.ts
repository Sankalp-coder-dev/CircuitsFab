import { kindsOf, type Lesson } from './engine.ts';
const BASICS = ['LED', 'R', 'LAMP', 'SW'];
/** The parts a lesson puts in the sidebar: what its steps ask for first, then what is already on the board, then a few basics to play with. */
export function lessonParts(l: Lesson): { need: string[]; extra: string[] } {
  const added = l.steps.flatMap((s) => s.do ?? []).filter((a) => a.startsWith('add ')).map((a) => a.split(/\s+/)[2]);
  const need = [...new Set([...added, ...Object.values(kindsOf(l))])];
  return { need, extra: BASICS.filter((t) => !need.includes(t)) };
}
