import { request } from "./api";

export type GradeKind = "sor" | "soch" | "control" | "selfwork" | "other";
export type Period = "7d" | "30d" | "term" | "semester" | "all";

export interface Grade {
  id: number; subject_id: number; subtopic_id: number | null; kind: GradeKind;
  score: number; max_score: number; percent: number; title: string; date: string;
  comment: string; source: string;
}
export interface GradeInput {
  subject_id: number; subtopic_id: number | null; kind: GradeKind; score: number; max_score: number; title: string;
  date?: string;      // ГГГГ-ММ-ДД; не указана = сегодня
  comment?: string;
}
export interface GradePatch {
  score?: number; max_score?: number; title?: string; kind?: GradeKind; date?: string; comment?: string;
}

export interface DynamicsPoint {
  id: number; date: string; percent: number; score: number; max_score: number;
  kind: GradeKind; title: string; comment: string;
}
export interface Dynamics {
  subject: { id: number; name: string };
  period: Period; period_label: string; from: string | null; to: string | null;
  kinds: GradeKind[];
  count: number; average_percent: number | null; last: DynamicsPoint | null; change: number | null;
  enough_for_trend: boolean; points: DynamicsPoint[];
  by_kind: { kind: GradeKind; count: number; average_percent: number }[];
}
export interface Comparison {
  period: Period; period_label: string; explanation: string;
  subjects: { id: number; name: string; count: number; average_percent: number | null;
              points: { date: string; percent: number }[] }[];
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const gradesApi = {
  list: () => request<Grade[]>("/api/grades"),
  add: (g: GradeInput) => request<Grade>("/api/grades", json("POST", g)),
  update: (id: number, g: GradePatch) => request<Grade>(`/api/grades/${id}`, json("PATCH", g)),
  remove: (id: number) => request<void>(`/api/grades/${id}`, { method: "DELETE" }),
  dynamics: (subjectId: number, period: Period, kinds: GradeKind[] = []) => {
    const q = new URLSearchParams({ subject_id: String(subjectId), period });
    kinds.forEach(k => q.append("kind", k));
    return request<Dynamics>(`/api/grades/dynamics?${q.toString()}`);
  },
  compare: (period: Period) => request<Comparison>(`/api/grades/compare?period=${period}`),
};
