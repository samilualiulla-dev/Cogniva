import { request } from "./api";

export interface UnfinishedAttempt {
  test_id: number; topic_id: number; topic_name: string; kind: "diagnostic" | "post_lesson";
  answered: number; total: number; last_activity: string;
}

export const getUnfinished = () => request<UnfinishedAttempt[]>("/api/tests/unfinished");
