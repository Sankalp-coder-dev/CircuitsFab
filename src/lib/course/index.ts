import type { Lesson, Unit } from './engine.ts';
const mods = import.meta.glob<{ default: Unit }>('./u*.ts', { eager: true });
export const UNITS: Unit[] = Object.keys(mods).sort().map((k) => mods[k].default);
export const COURSE = UNITS.filter((u) => u.id !== 'u13');
export const CHALLENGES = UNITS.find((u) => u.id === 'u13');
export const LESSONS: Lesson[] = UNITS.flatMap((u) => u.lessons);
export const lessonById = (id: string | undefined) => LESSONS.find((l) => l.id === id);
export const unitOf = (id: string) => UNITS.find((u) => u.lessons.some((l) => l.id === id));
export const nextLesson = (id: string) => { const i = LESSONS.findIndex((l) => l.id === id); return LESSONS[i + 1]; };
export { TEACH } from './teach.ts';
export { lessonParts } from './kit.ts';
/** "3.2" for the second lesson of unit 3 */
export const numberOf = (id: string) => { const u = UNITS.findIndex((x) => x.lessons.some((l) => l.id === id)); return u < 0 ? '' : `${u + 1}.${UNITS[u].lessons.findIndex((l) => l.id === id) + 1}`; };
