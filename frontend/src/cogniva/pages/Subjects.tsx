import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, levelColor, masteryLevel } from "../../design";
import type { SubjectTree } from "../api";
import { Icon } from "../Icon";
import type { Grade } from "../gradesApi";
import { subjectGrades } from "../gradeStats";
import { masterySummary } from "../subjectStats";
import "./subjects.css";

/** Каталог предметов: поиск, фильтр, компактные плитки. */
export default function Subjects({ subjects, grades }: { subjects: SubjectTree[]; grades: Grade[] }) {
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState<"all" | "data" | "diag">("all");
  const rows = useMemo(() => subjects.map(s => ({ s, m: masterySummary(s), g: subjectGrades(grades, s.id) })), [subjects, grades]);
  const shown = rows.filter(({ s, m, g }) =>
    s.name.toLowerCase().includes(query.trim().toLowerCase()) &&
    (only === "all" || (only === "data" ? m.assessed > 0 || g.count > 0 : m.withDiagnostic > 0)));

  return (
    <div className="subjects">
      <header className="page-head">
        <div><h1>Предметы</h1><p className="cg-muted">Выберите предмет: темы, уроки, диагностики и оценки в одном месте.</p></div>
      </header>
      <div className="subjects__tools">
        <input className="cg-input" placeholder="Найти предмет" value={query} onChange={e => setQuery(e.target.value)} aria-label="Поиск предмета" />
        <div className="seg" role="group" aria-label="Фильтр">
          {([["all", "Все"], ["data", "С результатами"], ["diag", "С диагностикой"]] as const).map(([k, l]) => (
            <button key={k} aria-pressed={only === k} onClick={() => setOnly(k)}>{l}</button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? <EmptyState icon={<Icon name="book" />} title="Ничего не найдено" description="Измените запрос или фильтр." /> : (
        <div className="subjects__grid">
          {shown.map(({ s, m, g }) => {
            const lvl = masteryLevel(m.avg, m.tasks);
            return (
              <Link key={s.id} to={`/subjects/${s.id}`} className="subj-tile">
                <div className="subj-tile__top">
                  <span className="subj-tile__mark" style={{ background: m.avg === null ? "var(--surface-2)" : levelColor(lvl) }}>{s.name[0]}</span>
                  <div><b>{s.name}</b><small>{s.topics.length} {s.topics.length === 1 ? "тема" : "темы"}{m.withDiagnostic ? " · есть диагностика" : ""}</small></div>
                </div>
                <div className="subj-tile__metrics">
                  <div><span>Освоение</span><b>{m.avg === null ? "Не оценено" : `${Math.round(m.avg * 100)}%`}</b></div>
                  <div><span>Оценки</span><b>{g.overall === null ? "Нет данных" : `${g.overall}%`}</b></div>
                </div>
                <div className="mini-bar"><span style={{ width: `${m.total ? (m.assessed / m.total) * 100 : 0}%` }} /></div>
                <small className="cg-muted">проверено {m.assessed} из {m.total} подтем</small>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
