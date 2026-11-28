/** API обучения: попытки диагностики, история, недавние темы. Все данные — с сервера. */
import { request } from "./api";

export type TestKind = "diagnostic" | "post_lesson";

export interface Question {
  id: number; number: number; qtype: "choice" | "numeric" | "text"; text: string; options: string[]; unit: string;
  graph: { type: string; x_label: string; y_label: string; points: number[][] } | null;
}
export interface GivenAnswer { number: number; text: string; answer: string }
export interface Attempt {
  test_id: number; topic_id: number; kind: TestKind; status: "in_progress" | "finished" | "abandoned";
  total: number; answered: number; started_at: string; last_activity: string;
  question: Question | null; answers: GivenAnswer[];
}
export interface HistorySubtopic {
  key: string; name: string; correct: number; total: number; accuracy: number; mastery_after: number; misconceptions: string[];
}
export interface HistoryItem {
  test_id: number; topic_id: number; topic_name: string; subject_id: number; subject_name: string; kind: TestKind;
  finished_at: string | null; score: number | null; answered: number; total: number; correct: number; incorrect: number;
  incomplete: boolean; weak_subtopics: string[]; subtopics: HistorySubtopic[]; recommendation: string;
}
export interface RecentItem {
  topic_id: number; topic_name: string; subject_id: number; subject_name: string; last_activity: string;
  action: string; lesson_id: number | null; mastery: number | null; assessed: number; subtopics: number;
}
export interface Unfinished {
  test_id: number; topic_id: number; topic_name: string; subject_id: number; subject_name: string; kind: TestKind;
  answered: number; total: number; last_activity: string;
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const learningApi = {
  active: (topicId: number, kind: TestKind) =>
    request<{ active: Attempt | null }>(`/api/tests/active?topic_id=${topicId}&kind=${kind}`).then(r => r.active),
  start: (topicId: number, kind: TestKind, restart = false) =>
    request<Attempt>("/api/tests", post({ topic_id: topicId, kind, restart })),
  answer: (testId: number, questionId: number, answer: string, expected: number) =>
    request<Attempt>(`/api/tests/${testId}/answers`, post({ question_id: questionId, answer, expected_number: expected })),
  finish: (testId: number) => request<Attempt>(`/api/tests/${testId}/finish`, post({})),
  history: (q: { topic_id?: number; subject_id?: number; kind?: TestKind } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
    return request<HistoryItem[]>(`/api/tests/history${p.toString() ? `?${p}` : ""}`);
  },
  unfinished: () => request<Unfinished[]>("/api/tests/unfinished"),
  recent: () => request<{ items: RecentItem[]; lessons_completed: number }>("/api/learning/recent"),
};

/** Дата с сервера приходит в UTC без «Z». */
export const serverDate = (iso: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z");
export const relTime = (iso: string) => {
  const d = serverDate(iso); const diff = (Date.now() - d.getTime()) / 60000;
  if (diff < 1) return "только что";
  if (diff < 60) return `${Math.round(diff)} мин назад`;
  if (diff < 60 * 24) return `${Math.round(diff / 60)} ч назад`;
  if (diff < 60 * 48) return "вчера";
  return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
};
