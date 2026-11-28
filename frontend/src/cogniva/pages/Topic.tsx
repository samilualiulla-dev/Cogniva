import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Button, Card, EmptyState, MasteryBadge, Modal, Skeleton } from "../../design";
import { ApiError, request } from "../api";
import { useData } from "../data";
import { Icon } from "../Icon";
import { learningApi, relTime, serverDate } from "../learningApi";
import type { Attempt, HistoryItem, TestKind } from "../learningApi";
import type { LessonData } from "../../scene-lab/types";
import LessonView from "./LessonView";
import AiTestModal from "../AiTestModal";
import { hasQuestions } from "../stats";
import ResultsView from "../../scene-lab/ResultsView";
import "./topic.css";

type Phase = "loading" | "overview" | "diagnostic" | "result" | "lesson" | "post" | "lessonResult";

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Что-то пошло не так");
const pct = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v * 100)}%`);

/* ------------------------------------------------------------------ */
/** Прохождение теста: продолжить/начать заново, минимальный экран вопроса, автосохранение на сервере. */
function TestRunner({ topicId, kind, crumbs, onFinished, onCancel }: {
  topicId: number; kind: TestKind; crumbs: string; onFinished: () => void; onCancel: () => void;
}) {
  const [att, setAtt] = useState<Attempt | null>(null);
  const [saved, setSaved] = useState<Attempt | null | undefined>(undefined);
  const [confirm, setConfirm] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const draftKey = att?.question ? `cogniva.draft.${att.test_id}.${att.question.id}` : "";

  // черновик текущего ответа (ещё не отправленного) — страховка на случай закрытия вкладки
  useEffect(() => { if (draftKey) { try { setValue(localStorage.getItem(draftKey) ?? ""); } catch { /* */ } } }, [draftKey]);
  useEffect(() => { if (draftKey) { try { localStorage.setItem(draftKey, value); } catch { /* */ } } }, [draftKey, value]);

  useEffect(() => {
    let alive = true;
    learningApi.active(topicId, kind).then(a => alive && setSaved(a)).catch(() => alive && setSaved(null));
    return () => { alive = false; };
  }, [topicId, kind]);

  const run = async (f: () => Promise<void>) => {
    setBusy(true); setError("");
    try { await f(); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const start = (restart: boolean) => run(async () => { setAtt(await learningApi.start(topicId, kind, restart)); setConfirm(false); setSaved(null); });
  const finish = (id: number) => run(async () => { await learningApi.finish(id); onFinished(); });

  const send = () => run(async () => {
    if (!att?.question || !value.trim()) return;
    try {
      const next = await learningApi.answer(att.test_id, att.question.id, value.trim(), att.answered + 1);
      try { localStorage.removeItem(draftKey); } catch { /* */ }
      setValue(""); setAtt(next); setSavedAt(new Date());
      if (!next.question) { await learningApi.finish(next.test_id); onFinished(); }
    } catch (e) {
      const fresh = await learningApi.active(topicId, kind).catch(() => null);   // вкладка устарела
      if (fresh) setAtt(fresh);
      throw e;
    }
  });

  const title = kind === "diagnostic" ? "Диагностика" : "Итоговый тест";

  if (saved === undefined && !att) return <div className="quiz"><Skeleton height={22} width="40%" /><Skeleton height={80} /></div>;

  // есть незавершённая попытка — простой диалог
  if (!att && saved) {
    return (
      <Modal open onClose={onCancel} title={confirm ? "Начать новую попытку?" : `У вас есть незавершённ${kind === "diagnostic" ? "ая диагностика" : "ый тест"}`}
        footer={confirm ? (<>
          <Button variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>Отмена</Button>
          <Button variant="danger" onClick={() => start(true)} disabled={busy}>Да, начать заново</Button>
        </>) : (<>
          <Button variant="secondary" onClick={() => setConfirm(true)}>Начать заново</Button>
          <Button onClick={() => { setAtt(saved); setSaved(null); }}>Продолжить тест</Button>
        </>)}>
        {confirm
          ? <p>Текущий незавершённый прогресс будет сброшен. Завершённые результаты останутся в истории.</p>
          : <p>Вы остановились на вопросе {Math.min(saved.answered + 1, saved.total)} из {saved.total}. Ваши предыдущие ответы сохранены
              {saved.last_activity ? ` (последнее действие ${relTime(saved.last_activity)})` : ""}.</p>}
        {error && <p className="t-error" role="alert">{error}</p>}
      </Modal>
    );
  }

  // попытки нет — короткое вступление
  if (!att) {
    return (
      <div className="quiz">
        <div className="quiz__crumbs">{crumbs}</div>
        <h1 className="quiz__title">{title}</h1>
        <p className="cg-muted">Несколько вопросов по теме. Ответы проверяет программа, прогресс сохраняется после каждого ответа: можно выйти и продолжить позже.</p>
        <div className="cg-row" style={{ marginTop: 20 }}>
          <Button size="lg" onClick={() => start(false)} disabled={busy}>Начать</Button>
          <Button variant="ghost" onClick={onCancel}>Назад к теме</Button>
        </div>
        {error && <p className="t-error" role="alert">{error}</p>}
      </div>
    );
  }

  const q = att.question;
  const number = Math.min(att.answered + 1, att.total);
  return (
    <div className="quiz">
      <div className="quiz__crumbs">{crumbs}</div>
      <div className="quiz__top">
        <h1 className="quiz__title">{title}</h1>
        <span className="quiz__counter">Вопрос {number} из {att.total}</span>
      </div>
      <div className="quiz__bar" role="progressbar" aria-valuemin={0} aria-valuemax={att.total} aria-valuenow={att.answered}>
        <span style={{ width: `${(att.answered / Math.max(att.total, 1)) * 100}%` }} />
      </div>

      {q && (
        <form className="quiz__body" onSubmit={e => { e.preventDefault(); send(); }}>
          <p className="quiz__question">{q.text}</p>
          {q.graph && (
            <p className="quiz__graph">График {q.graph.y_label} от {q.graph.x_label}: прямая через точки{" "}
              {q.graph.points.map(p => `(${p[0]}; ${p[1]})`).join(" и ")}</p>
          )}
          {q.qtype === "choice" && (
            <div className="quiz__options" role="radiogroup">
              {q.options.map((o, i) => (
                <label key={i} className={`quiz__option${value === String(i) ? " is-on" : ""}`}>
                  <input type="radio" name="opt" checked={value === String(i)} onChange={() => setValue(String(i))} />
                  <span className="quiz__letter">{String.fromCharCode(65 + i)}</span>
                  <span>{o}</span>
                </label>
              ))}
            </div>
          )}
          {q.qtype === "numeric" && (
            <div className="quiz__numeric">
              <input className="cg-input" inputMode="decimal" value={value} onChange={e => setValue(e.target.value)}
                placeholder="Ваш ответ" aria-label="Ответ числом" autoFocus />
              {q.unit && <span>{q.unit}</span>}
            </div>
          )}
          {q.qtype === "text" && (
            <textarea className="cg-input quiz__text" value={value} onChange={e => setValue(e.target.value)}
              placeholder="Напишите ответ своими словами" aria-label="Ответ" />
          )}
          <div className="quiz__actions">
            <Button type="submit" size="lg" disabled={busy || !value.trim()}>
              {number === att.total ? "Ответить и завершить" : "Ответить"}
            </Button>
            {att.answered > 0 && (
              <button type="button" className="quiz__link" disabled={busy} onClick={() => finish(att.test_id)}>Завершить досрочно</button>
            )}
          </div>
        </form>
      )}
      {error && <p className="t-error" role="alert">{error}</p>}

      <div className="quiz__foot">
        <span className="quiz__saved"><Icon name="check" size={14} />
          {savedAt ? `Сохранено ${savedAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : "Ответы сохраняются автоматически"}</span>
        {att.answers.length > 0 && (
          <details className="quiz__given">
            <summary>Ваши ответы ({att.answers.length})</summary>
            <ol>{att.answers.map(a => <li key={a.number}><span className="cg-muted">{a.text}</span><br /><b>{a.answer}</b></li>)}</ol>
          </details>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
function DiagnosticResult({ item, topicKeys, onLesson, onRetry, backTo }: {
  item: HistoryItem; topicKeys: number; onLesson: () => void; onRetry: () => void; backTo: string;
}) {
  const good = item.subtopics.filter(s => !item.weak_subtopics.includes(s.key));
  const weak = item.subtopics.filter(s => item.weak_subtopics.includes(s.key));
  return (
    <div className="result">
      <div className="result__head">
        <div className="result__score">{pct(item.score)}</div>
        <div>
          <h1>Итоги диагностики</h1>
          <p className="cg-muted">{item.subject_name} · {item.topic_name}
            {item.finished_at ? ` · ${serverDate(item.finished_at).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}` : ""}</p>
        </div>
      </div>
      <div className="result__nums">
        <div><b>{item.correct}</b><span>верно</span></div>
        <div><b>{item.incorrect}</b><span>неверно</span></div>
        <div><b>{item.answered}</b><span>из {item.total} отвечено</span></div>
      </div>
      {item.incomplete && <p className="result__note"><Icon name="alert" size={16} /> Тест завершён досрочно — выводы менее надёжны.</p>}

      <div className="result__cols">
        <section>
          <h3><Icon name="check" size={16} /> Понимаете хорошо</h3>
          {good.length ? good.map(s => <div key={s.key} className="result__row"><span>{s.name}</span><span>{s.correct} из {s.total}</span></div>)
            : <p className="cg-muted">Пока таких подтем нет.</p>}
        </section>
        <section>
          <h3><Icon name="refresh" size={16} /> Стоит повторить</h3>
          {weak.length ? weak.map(s => (
            <div key={s.key} className="result__row result__row--weak">
              <span>{s.name}{s.misconceptions.length > 0 && <small>{s.misconceptions.join("; ")}</small>}</span>
              <span>{s.correct} из {s.total}</span>
            </div>)) : <p className="cg-muted">Слабых мест не найдено.</p>}
        </section>
      </div>

      {item.recommendation && (
        <div className="result__reco"><Icon name="spark" size={18} /><div><b>Рекомендация Cogniva</b><p>{item.recommendation}</p></div></div>
      )}
      {item.subtopics.length < topicKeys && (
        <p className="cg-muted result__caveat">Диагностика проверила {item.subtopics.length} из {topicKeys} подтем этой темы. Это не оценка всего предмета.</p>
      )}
      <div className="cg-row result__actions">
        <Button size="lg" onClick={onLesson}><Icon name="play" size={16} /> Начать урок</Button>
        <Link to={backTo} className="cg-btn cg-btn--secondary cg-btn--lg">Вернуться к предмету</Link>
        <Button variant="ghost" onClick={onRetry}>Пройти заново</Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
export default function Topic() {
  const { id } = useParams();
  const topicId = Number(id);
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const { state, reload } = useData();
  const subjects = state.status === "ready" ? state.subjects : [];
  const subject = subjects.find(s => s.topics.some(t => t.id === topicId));
  const topic = subject?.topics.find(t => t.id === topicId);
  const keyed = useMemo(() => topic?.subtopics.filter(hasQuestions) ?? [], [topic]);
  const [aiOpen, setAiOpen] = useState(false);

  const [phase, setPhase] = useState<Phase>("loading");
  const [last, setLast] = useState<HistoryItem | null>(null);
  const [hasActive, setHasActive] = useState(false);
  const [lesson, setLesson] = useState<LessonData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const loadLast = useCallback(async () => {
    const h = await learningApi.history({ topic_id: topicId, kind: "diagnostic" });
    setLast(h[0] ?? null);
    return h[0] ?? null;
  }, [topicId]);

  useEffect(() => {
    if (!topic) return;
    let alive = true;
    (async () => {
      try {
        const lessonId = Number(params.get("lesson"));
        if (lessonId) {
          const l = await request<LessonData>(`/api/lessons/${lessonId}`);
          if (alive) { setLesson(l); setPhase("lesson"); }
          await loadLast();
          return;
        }
        const [active] = await Promise.all([learningApi.active(topicId, "diagnostic"), loadLast()]);
        if (!alive) return;
        setHasActive(!!active);
        setPhase(params.get("start") === "diagnostic" ? "diagnostic" : "overview");
      } catch (e) { if (alive) { setError(errText(e)); setPhase("overview"); } }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicId, !!topic, params.get("start")]);

  if (state.status !== "ready") return <Skeleton height={200} />;
  if (!subject || !topic) {
    return <Card><EmptyState icon={<Icon name="book" />} title="Тема не найдена"
      action={<Button variant="secondary" onClick={() => nav("/learn")}>К предметам</Button>} /></Card>;
  }
  const crumbs = `${subject.name} · ${topic.name}`;
  const backTo = `/subjects/${subject.id}`;

  const startLesson = async () => {
    setBusy(true); setError("");
    try {
      const l = await request<LessonData>("/api/lessons", { method: "POST", body: JSON.stringify({ topic_id: topicId }) });
      setLesson(l); setPhase("lesson"); setParams({ lesson: String(l.id) }, { replace: true });
      void reload();
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const afterDiagnostic = async () => {
    await Promise.all([loadLast(), reload()]);
    setHasActive(false); setPhase("result");
  };
  const toOverview = () => {
    setParams({}, { replace: true }); setPhase("overview");
    learningApi.active(topicId, "diagnostic").then(a => setHasActive(!!a)).catch(() => undefined);
  };

  return (
    <div className="topic">
      {phase !== "diagnostic" && phase !== "post" && (
        <nav className="topic__crumbs" aria-label="Навигация">
          <Link to="/learn">Предметы</Link><span>/</span><Link to={backTo}>{subject.name}</Link><span>/</span><span>{topic.name}</span>
        </nav>
      )}
      {error && <p className="t-error" role="alert">{error}</p>}

      {phase === "loading" && <Skeleton height={180} />}

      {phase === "overview" && (
        <div className="topic__overview">
          <header>
            <h1>{topic.name}</h1>
            <p className="cg-muted">{subject.name} · {topic.subtopics.length} подтем</p>
          </header>
          <div className="topic__actions">
            {keyed.length > 0 ? (
              <button className="action-tile action-tile--main" onClick={() => setPhase("diagnostic")}>
                <Icon name="target" size={22} />
                <span><b>{hasActive ? "Продолжить диагностику" : last ? "Пройти диагностику заново" : "Пройти диагностику"}</b>
                  <small>{hasActive ? "Есть незавершённая попытка" : "8 вопросов · около 10 минут"}</small></span>
              </button>
            ) : (
              <button className="action-tile action-tile--main" onClick={() => setAiOpen(true)}>
                <Icon name="spark" size={22} />
                <span><b>Составить диагностику с ИИ</b><small>Для этой темы ещё нет вопросов — ИИ подготовит их</small></span>
              </button>
            )}
            <button className="action-tile" onClick={startLesson} disabled={busy || keyed.length === 0}>
              <Icon name="book" size={22} /><span><b>Начать урок</b><small>Объяснение, формулы, 3D-модель</small></span>
            </button>
            {keyed.length > 0 && (
              <button className="action-tile" onClick={() => setAiOpen(true)}>
                <Icon name="spark" size={22} /><span><b>Новые вопросы от ИИ</b><small>Добавить в диагностику задачи по пожеланию</small></span>
              </button>
            )}
            <Link className="action-tile" to={`/ai?topic=${topic.id}`}>
              <Icon name="chat" size={22} /><span><b>Спросить ИИ-репетитора</b><small>С учётом ваших результатов</small></span>
            </Link>
          </div>

          {last && (
            <button className="last-result" onClick={() => setPhase("result")}>
              <span className="last-result__score">{pct(last.score)}</span>
              <span><b>Последняя диагностика</b><small>{last.correct} из {last.answered} верно · {last.finished_at ? relTime(last.finished_at) : ""}</small></span>
              <span className="last-result__more">Подробнее <Icon name="arrow" size={14} /></span>
            </button>
          )}

          <section className="topic__subs">
            <h2>Подтемы</h2>
            {topic.subtopics.map(st => (
              <div key={st.id} className="sub-line">
                <div><b>{st.name}</b>{st.description && <small>{st.description}</small>}</div>
                <MasteryBadge mastery={st.progress.mastery} tasksDone={st.progress.tasks_done} />
              </div>
            ))}
          </section>
        </div>
      )}

      {phase === "diagnostic" && (
        <TestRunner topicId={topicId} kind="diagnostic" crumbs={crumbs}
          onFinished={afterDiagnostic} onCancel={toOverview} />
      )}

      {phase === "result" && last && (
        <DiagnosticResult item={last} topicKeys={keyed.length} onLesson={startLesson}
          onRetry={() => setPhase("diagnostic")} backTo={backTo} />
      )}
      {phase === "result" && !last && <Card><EmptyState title="Результатов пока нет" action={<Button onClick={toOverview}>К теме</Button>} /></Card>}

      {phase === "lesson" && lesson && (
        <LessonView lesson={lesson} topic={topic} subjectName={subject.name}
          onFinish={() => setPhase("post")} onExit={toOverview} />
      )}

      {phase === "post" && (
        <TestRunner topicId={topicId} kind="post_lesson" crumbs={crumbs}
          onFinished={async () => { await reload(); setPhase("lessonResult"); }} onCancel={() => setPhase("lesson")} />
      )}

      {phase === "lessonResult" && lesson && (
        <div className="topic__lesson-result">
          <ResultsView lessonId={lesson.id} />
          <div className="cg-row">
            <Link to={backTo} className="cg-btn cg-btn--primary cg-btn--md">Вернуться к предмету</Link>
            <Button variant="secondary" onClick={toOverview}>К теме</Button>
          </div>
        </div>
      )}
      {busy && phase === "overview" && <p className="cg-muted">Готовим урок…</p>}
      {aiOpen && <AiTestModal subjects={subjects} topicId={topic.id} topicName={topic.name} onClose={() => setAiOpen(false)} />}
    </div>
  );
}
