import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, levelColor, masteryLevel } from "../../design";
import type { Overview } from "../../welcome/types";
import type { SubjectTree } from "../api";
import { useAuth } from "../auth";
import { useData } from "../data";
import type { Grade } from "../gradesApi";
import { subjectGrades } from "../gradeStats";
import { Icon } from "../Icon";
import { masterySummary } from "../subjectStats";
import { plural } from "../stats";
import GradeDynamics from "./GradeDynamics";
import GradesModal from "./GradesModal";
import "./profile.css";

/** Мини-график последних оценок предмета (только реальные точки; одна оценка — одна точка). */
function Spark({ grades }: { grades: Grade[] }) {
  const pts = [...grades].sort((a, b) => a.date.localeCompare(b.date)).slice(-8).map(g => g.percent);
  if (pts.length === 0) return <span className="spark spark--empty">—</span>;
  const w = 72, h = 22;
  const xy = pts.map((p, i) => [pts.length === 1 ? w / 2 : (i / (pts.length - 1)) * w, h - (p / 100) * (h - 4) - 2]);
  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
      {xy.length > 1 && <polyline points={xy.map(p => p.join(",")).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeLinejoin="round" />}
      <circle cx={xy[xy.length - 1][0]} cy={xy[xy.length - 1][1]} r="2.8" fill="var(--accent)" />
    </svg>
  );
}

export default function Profile({ subjects }: { overview: Overview; subjects: SubjectTree[] }) {
  const { student } = useAuth();
  const { state, reload } = useData();
  const grades = state.status === "ready" ? state.grades : [];
  const [activeId, setActiveId] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const closeModal = useCallback(() => setActiveId(null), []);

  const rows = useMemo(() => subjects.map(s => ({ s, m: masterySummary(s), g: subjectGrades(grades, s.id),
    list: grades.filter(x => x.subject_id === s.id) }))
    .sort((a, b) => (b.m.assessed + b.list.length) - (a.m.assessed + a.list.length)), [subjects, grades]);
  const withData = rows.filter(r => r.m.assessed > 0 || r.list.length > 0);
  const shown = showAll || withData.length === 0 ? rows : withData;

  const assessed = rows.reduce((n, r) => n + r.m.assessed, 0);
  const total = rows.reduce((n, r) => n + r.m.total, 0);
  const allPct = grades.length ? Math.round(grades.reduce((a, g) => a + g.score, 0) / grades.reduce((a, g) => a + g.max_score, 0) * 1000) / 10 : null;
  const active = subjects.find(s => s.id === activeId) ?? null;

  return (
    <div className="pf2">
      <header className="pf2__head">
        <div className="pf-avatar" aria-hidden>{(student?.display_name.trim()[0] ?? "?").toUpperCase()}</div>
        <div className="pf2__who">
          <h1>{student?.display_name ?? "Профиль"}</h1>
          <div className="cg-row">{student && <Badge tone="accent">{student.grade_level} класс</Badge>}
            {student && <span className="cg-muted">логин: {student.username}</span>}</div>
        </div>
        <dl className="pf2__sum">
          <div><dt>Школьные оценки</dt><dd>{allPct === null ? "Нет данных" : `${allPct}%`}</dd><small>{grades.length} {plural(grades.length, ["работа", "работы", "работ"])}</small></div>
          <div><dt>Проверено подтем</dt><dd>{assessed} <small>из {total}</small></dd><small>по тестам Cogniva</small></div>
        </dl>
      </header>

      <section>
        <div className="pf2__title">
          <h2>Предметы</h2>
          {withData.length > 0 && withData.length < rows.length && (
            <button className="quiz__link" onClick={() => setShowAll(v => !v)}>{showAll ? "Только с данными" : `Показать все (${rows.length})`}</button>
          )}
        </div>
        <p className="pf-note">Оценки — это ваши СОР, СОЧ, контрольные (сумма баллов к сумме максимумов). Освоение — результат тестов Cogniva по темам. Это разные показатели.</p>
        <div className="pf2__table" role="table">
          <div className="pf2__row pf2__row--head" role="row">
            <span>Предмет</span><span>Оценки</span><span>Освоение по тестам</span><span>Подтемы</span><span />
          </div>
          {shown.map(({ s, m, g, list }) => (
            <div className="pf2__row" role="row" key={s.id}>
              <Link to={`/subjects/${s.id}`} className="pf2__name">{s.name}</Link>
              <span className="pf2__grades"><b>{g.overall === null ? "Нет данных" : `${g.overall}%`}</b><Spark grades={list} /></span>
              <span className="pf2__mastery">
                {m.avg === null ? <span className="cg-muted">Не оценено</span> : <>
                  <span className="mini-bar"><span style={{ width: `${m.avg * 100}%`, background: levelColor(masteryLevel(m.avg, m.tasks)) }} /></span>
                  <b>{Math.round(m.avg * 100)}%</b></>}
              </span>
              <span className="cg-muted">{m.assessed} из {m.total}</span>
              <span className="pf2__acts">
                <button className="icon-btn" title="Добавить оценку" aria-label={`Добавить оценку: ${s.name}`} onClick={() => setActiveId(s.id)}><Icon name="plus" size={16} /></button>
                <Link className="icon-btn" title="Подробная статистика" aria-label={`Открыть ${s.name}`} to={`/subjects/${s.id}?tab=grades`}><Icon name="chart" size={16} /></Link>
              </span>
            </div>
          ))}
        </div>
      </section>

      <section>
        <GradeDynamics subjects={subjects} grades={grades} onAdd={setActiveId} />
      </section>

      {active && <GradesModal subject={active} grades={grades} onClose={closeModal} onChanged={reload} />}
    </div>
  );
}
