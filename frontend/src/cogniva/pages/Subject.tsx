import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, Card, EmptyState, MasteryBadge, Skeleton, Tabs, levelColor, masteryLevel } from "../../design";
import type { SubjectTree } from "../api";
import { useData } from "../data";
import type { Grade } from "../gradesApi";
import { subjectGrades } from "../gradeStats";
import { Icon } from "../Icon";
import { learningApi, relTime } from "../learningApi";
import type { HistoryItem } from "../learningApi";
import { hasQuestions, plural } from "../stats";
import { masterySummary, subjectDescription } from "../subjectStats";
import GradeDynamics from "./GradeDynamics";
import GradesModal from "./GradesModal";
import AiTestModal from "../AiTestModal";
import { Button as Btn } from "../../design";
import "./subjects.css";

const TABS = [{ id: "topics", label: "Темы" }, { id: "grades", label: "Оценки" }, { id: "tests", label: "Диагностики" }];

/** Страница предмета: обучение (темы) и аналитика (оценки, история тестов) во вкладках. */
export default function Subject({ subjects, grades, onGradesChanged }: {
  subjects: SubjectTree[]; grades: Grade[]; onGradesChanged: () => Promise<void>;
}) {
  const { id } = useParams();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "topics";
  const { reload } = useData();
  const subject = subjects.find(s => s.id === Number(id));
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const [modal, setModal] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);

  useEffect(() => {
    if (!subject) return;
    learningApi.history({ subject_id: subject.id }).then(setHistory).catch(() => setHistory([]));
  }, [subject?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const refresh = useCallback(async () => { await Promise.all([onGradesChanged(), reload()]); }, [onGradesChanged, reload]);

  if (!subject) return <Card><EmptyState icon={<Icon name="book" />} title="Предмет не найден"
    action={<Button variant="secondary" onClick={() => nav("/learn")}>К предметам</Button>} /></Card>;

  const m = masterySummary(subject);
  const g = subjectGrades(grades, subject.id);
  const subs = subject.topics.flatMap(t => t.subtopics.map(s => ({ ...s, topicId: t.id })));
  const weakest = subs.filter(s => s.progress.assessed && s.progress.mastery !== null && s.progress.mastery < 0.6)
    .sort((a, b) => (a.progress.mastery ?? 0) - (b.progress.mastery ?? 0))[0];
  const untested = subs.find(s => !s.progress.assessed && hasQuestions(s));

  return (
    <div className="subject">
      <nav className="topic__crumbs"><Link to="/learn">Предметы</Link><span>/</span><span>{subject.name}</span></nav>
      <header className="subject__head">
        <div>
          <h1>{subject.name}</h1>
          <p className="cg-muted">{subjectDescription(subject.name)}</p>
        </div>
        <Btn variant="secondary" onClick={() => setAiOpen(true)}><Icon name="spark" size={16} /> Новая тема с ИИ-тестом</Btn>
      </header>

      <div className="strip">
        <div><span>Школьные оценки</span><b>{g.overall === null ? "Нет данных" : `${g.overall}%`}</b><small>{g.count ? `${g.count} ${plural(g.count, ["работа", "работы", "работ"])} · СОР ${g.sor ?? "—"}% · СОЧ ${g.soch ?? "—"}%` : "добавьте первую оценку"}</small></div>
        <div><span>Освоение по тестам</span><b>{m.avg === null ? "Не оценено" : `${Math.round(m.avg * 100)}%`}</b><small>проверено {m.assessed} из {m.total} подтем</small></div>
        <div><span>Диагностик пройдено</span><b>{history === null ? "…" : history.filter(h => h.kind === "diagnostic").length}</b><small>{history?.[0]?.finished_at ? `последняя ${relTime(history[0].finished_at)}` : "ещё не было"}</small></div>
      </div>

      {(weakest || untested) && (
        <div className="reco-line">
          <Icon name="spark" size={18} />
          <span>{weakest
            ? <>Рекомендуем повторить «{weakest.name}»: освоение {Math.round((weakest.progress.mastery ?? 0) * 100)}%.{weakest.progress.difficulties[0] ? ` Трудность: ${weakest.progress.difficulties[0]}.` : ""}</>
            : <>Подтема «{untested!.name}» ещё не проверялась — начните с короткой диагностики.</>}</span>
          <Link className="cg-btn cg-btn--primary cg-btn--sm" to={`/topic/${(weakest ?? untested)!.topicId}`}>Открыть тему</Link>
        </div>
      )}

      <Tabs tabs={TABS} active={tab} onChange={t => setParams({ tab: t }, { replace: true })} />

      {tab === "topics" && (
        <div className="topic-list">
          {subject.topics.length === 0 && <EmptyState icon={<Icon name="book" />} title="Тем пока нет" />}
          {subject.topics.map(t => {
            const assessed = t.subtopics.filter(s => s.progress.assessed);
            const avg = assessed.length ? assessed.reduce((a, s) => a + (s.progress.mastery ?? 0), 0) / assessed.length : null;
            const hasDiag = t.subtopics.some(hasQuestions);
            return (
              <section key={t.id} className="topic-block">
                <div className="topic-block__head">
                  <div><h3>{t.name}</h3>
                    <small className="cg-muted">{t.subtopics.length} подтем · {avg === null ? "не оценено" : `освоение ${Math.round(avg * 100)}%`}</small></div>
                  <Link className={`cg-btn cg-btn--${hasDiag ? "primary" : "secondary"} cg-btn--sm`} to={`/topic/${t.id}`}>
                    {hasDiag ? "Открыть тему" : "Подробнее"} <Icon name="arrow" size={14} /></Link>
                </div>
                <ul className="topic-block__subs">
                  {t.subtopics.map(s => (
                    <li key={s.id}>
                      <i style={{ background: levelColor(masteryLevel(s.progress.mastery, s.progress.tasks_done)) }} />
                      <span>{s.name}</span>
                      <MasteryBadge mastery={s.progress.mastery} tasksDone={s.progress.tasks_done} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {tab === "grades" && (
        <GradeDynamics subjects={subjects} grades={grades} fixedSubjectId={subject.id}
          title={`${subject.name} → Динамика оценок`} onAdd={() => setModal(true)} />
      )}

      {tab === "tests" && (
        <div className="hist">
          {history === null && <Skeleton height={60} />}
          {history?.length === 0 && <EmptyState icon={<Icon name="target" />} title="Диагностик пока не было"
            description="Откройте тему и пройдите короткую диагностику — результат появится здесь." />}
          {history && history.length > 0 && (
            <table className="hist__table">
              <thead><tr><th>Дата</th><th>Тема</th><th>Тип</th><th>Результат</th><th /></tr></thead>
              <tbody>{history.map(h => (
                <tr key={h.test_id}>
                  <td>{h.finished_at ? relTime(h.finished_at) : "—"}</td>
                  <td>{h.topic_name}</td>
                  <td>{h.kind === "diagnostic" ? "Диагностика" : "Итоговый тест"}{h.incomplete ? " (досрочно)" : ""}</td>
                  <td><b>{h.score === null ? "—" : `${Math.round(h.score * 100)}%`}</b> <span className="cg-muted">{h.correct} из {h.answered}</span></td>
                  <td><Link to={`/topic/${h.topic_id}`}>К теме</Link></td>
                </tr>))}</tbody>
            </table>
          )}
        </div>
      )}

      {aiOpen && <AiTestModal subjects={subjects} subjectId={subject.id} onClose={() => setAiOpen(false)} />}
      {modal && <GradesModal subject={subject} grades={grades} onClose={() => setModal(false)} onChanged={refresh} />}
    </div>
  );
}
