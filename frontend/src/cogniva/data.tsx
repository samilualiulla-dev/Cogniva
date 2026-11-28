import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from "react";
import type { Overview } from "../welcome/types";
import { api, ApiError, SubjectTree } from "./api";
import { gradesApi, type Grade } from "./gradesApi";

type State =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; overview: Overview; subjects: SubjectTree[]; grades: Grade[] };
interface DataValue { state: State; reload: () => Promise<void> }
const DataContext = createContext<DataValue | null>(null);

/** Данные ученика общие для всех страниц. reload() вызывается после каждого изменения
 *  (оценка, диагностика, урок), чтобы главная, профиль и предметы сразу показывали новое. */
export function DataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const reload = useCallback(async () => {
    try {
      const [overview, subjects, grades] = await Promise.all([api.overview(), api.subjects(), gradesApi.list()]);
      setState({ status: "ready", overview, subjects, grades });
    } catch (e) {
      setState(s => s.status === "ready" ? s : { status: "error", error: e instanceof ApiError ? e.message : "Не удалось загрузить данные" });
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  // вернулись на вкладку — подтягиваем свежие данные (например, тест пройден в другой вкладке)
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", onFocus);
    return () => document.removeEventListener("visibilitychange", onFocus);
  }, [reload]);
  return <DataContext.Provider value={{ state, reload }}>{children}</DataContext.Provider>;
}

export function useData(): DataValue {
  const v = useContext(DataContext);
  if (!v) throw new Error("useData нужно вызывать внутри DataProvider");
  return v;
}
