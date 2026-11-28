import type { SubjectTree } from "./api";
import { QUESTION_KEYS } from "./stats";

/** Освоение предмета = среднее по ПРОВЕРЕННЫМ подтемам (непроверенные не считаются и не становятся 0%). */
export function masterySummary(s: SubjectTree) {
  const subs = s.topics.flatMap(t => t.subtopics);
  const assessed = subs.filter(x => x.progress.assessed && x.progress.mastery !== null);
  const avg = assessed.length ? assessed.reduce((sum, x) => sum + (x.progress.mastery as number), 0) / assessed.length : null;
  const tasks = assessed.reduce((sum, x) => sum + x.progress.tasks_done, 0);
  const withDiagnostic = s.topics.filter(t => t.subtopics.some(x => QUESTION_KEYS.has(x.key))).length;
  return { total: subs.length, assessed: assessed.length, avg, tasks, withDiagnostic };
}

const DESCRIPTIONS: Record<string, string> = {
  "Физика": "Как движутся тела: перемещение, скорость, ускорение, графики движения и бросок под углом.",
  "Алгебра": "Уравнения, функции и преобразования выражений.",
  "Геометрия": "Фигуры на плоскости, их свойства и измерения.",
  "Химия": "Вещества, их строение и превращения.",
  "Биология": "Клетка, организм и живая природа.",
  "Информатика": "Алгоритмы, данные и программирование.",
  "Английский язык": "Навыки чтения, письма, речи и грамматика.",
};
export const subjectDescription = (name: string) => DESCRIPTIONS[name] ?? "Темы, оценки и диагностики по предмету.";
