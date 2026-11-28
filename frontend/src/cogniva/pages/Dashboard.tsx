import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Skeleton, levelColor, masteryLevel } from "../../design";
import { buildSummary, firstName } from "../../welcome/greeting";
import type { Overview } from "../../welcome/types";
import type { SubjectTree } from "../api";
import { useAuth } from "../auth";
import { Icon } from "../Icon";
import { learningApi, relTime } from "../learningApi";
import type { HistoryItem, RecentItem, Unfinished } from "../learningApi";
import { buildTimeline, computeStats, flattenSubjects, formatShortDate, pickRecommendation } from "../stats";
import "./dashboard.css";

const today = () => new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });

/** Главная: что учить дальше, что продолжить, что не завершено. Только реальные данные ученика. */
export default function Dashboard({ overview, subjects }: { overview: Overview; subjects: SubjectTree[] }) {
  const { student } = useAuth();
  const rows = flattenSubjects(subjects);
  const summary = buildSummary(overview);
  const stats = computeStats(rows, overview);
  const reco = pickRecommendation(rows);
  const timeline = buildTimeline(rows, overview, 5);

  const [unfinished, setUnfinished] = useState<Unfinished[] | null>(null);
  const [recent, setRecent] = useState<{ items: RecentItem[]; lessons_completed: number } | null>(null);
  const [lastTest, setLastTest] = useState<HistoryItem | null | undefined>(undefined);
  useEffect(() => {
    learningApi.unfinished().then(setUnfinished).catch(() => setUnfinished([]));
    learningApi.recent().then(setRecent).catch(() => setRecent({ items: [], lessons_completed: 0 }));
    learningApi.history().then(h => setLastTest(h[0] ?? null)).catch(() => setLastTest(null));
  }, [overview]);

  // текст рекомендации дополняем выводом последней диагностики по этой же теме, если он есть
  const recoTopicNote = reco && lastTest && lastTest.topic_id === reco.row.topicId && lastTest.recommendation ? lastTest.recommendation : "";
  const physicsTopic = rows.find(r => r.key === "velocity")?.topicId;
  const isNew = summary.kind === "new" && !unfinished?.length;

  return (
    <div className="dash2">
      <header className="dash2__hello">
        <div className="cg-eyebrow">{today()}</div>
        <h1>Привет, {firstName(student?.display_name)}</h1>
        <p className="cg-muted">{student ? `${student.grade_level} класс · ` : ""}{summary.text}</p>
      </header>

      {isNew ? (
        <section className="start">
          <h2>С чего начать</h2>
          <ol className="start__steps">
            <li><span>1</span><div><b>Пройдите короткую диагностику</b><small>8 вопросов по кинематике — система увидит, что вы уже знаете.</small></div>
              {physicsTopic && <Link className="cg-btn cg-btn--primary cg-btn--sm" to={`/topic/${physicsTopic}?start=diagnostic`}>Начать</Link>}</li>
            <li><span>2</span><div><b>Получите персональный урок</b><small>Объяснение, формулы и 3D-модель подбираются по вашим ошибкам.</small></div></li>
            <li><span>3</span><div><b>Добавьте школьные оценки</b><small>Увидите динамику по каждому предмету.</small></div>
              <Link className="cg-btn cg-btn--secondary cg-btn--sm" to="/profile">В профиль</Link></li>
          </ol>
        </section>
      ) : (
        <div className="dash2__grid">
          <div className="dash2__main">
            {reco && (
              <section className="reco">
                <div className="reco__label"><Icon name="spark" size={16} /> Рекомендация Cogniva</div>
                <h2>{reco.kind === "review" ? `Повторить тему «${reco.row.name}»` : `Начать тему «${reco.row.name}»`}</h2>
                <p>{reco.text}{recoTopicNote ? ` ${recoTopicNote}` : ""}</p>
                <div className="reco__foot">
                  <span className="cg-muted">{reco.row.subjectName} · {reco.row.topicName}</span>
                  <Link className="cg-btn cg-btn--primary cg-btn--md" to={`/topic/${reco.row.topicId}`}>Продолжить обучение <Icon name="arrow" size={16} /></Link>
                </div>
              </section>
            )}

            {unfinished && unfinished.length > 0 && (
              <section className="panel panel--warn">
                <h3><Icon name="clock" size={18} /> Незавершённая диагностика</h3>
                {unfinished.slice(0, 3).map(u => (
                  <div className="line" key={u.test_id}>
                    <div><b>{u.subject_name} · {u.topic_name}</b>
                      <small>Вопрос {Math.min(u.answered + 1, u.total)} из {u.total} · {relTime(u.last_activity)}</small></div>
                    <Link className="cg-btn cg-btn--primary cg-btn--sm" to={`/topic/${u.topic_id}?start=diagnostic`}>Продолжить</Link>
                  </div>
                ))}
              </section>
            )}

            <section className="panel">
              <h3><Icon name="play" size={18} /> Продолжить обучение</h3>
              {recent === null && <Skeleton height={48} />}
              {recent?.items.length === 0 && <p className="cg-muted">Здесь появятся темы, которые вы недавно открывали.</p>}
              {recent?.items.map(r => (
                <div className="line" key={r.topic_id}>
                  <div className="line__info">
                    <b>{r.subject_name} · {r.topic_name}</b>
                    <small>{r.action} · {relTime(r.last_activity)}</small>
                    <div className="line__bar" title="Освоение по тестам">
                      <span style={{ width: `${(r.mastery ?? 0) * 100}%`, background: levelColor(masteryLevel(r.mastery, r.assessed ? 1 : 0)) }} />
                    </div>
                  </div>
                  <span className="line__pct">{r.mastery === null ? "Не оценено" : `${Math.round(r.mastery * 100)}%`}</span>
                  <Link className="cg-btn cg-btn--secondary cg-btn--sm" to={r.lesson_id ? `/topic/${r.topic_id}?lesson=${r.lesson_id}` : `/topic/${r.topic_id}`}>Продолжить</Link>
                </div>
              ))}
            </section>
          </div>

          <aside className="dash2__side">
            <section className="overview">
              <h3>Обзор</h3>
              <dl>
                <div><dt>Оценено подтем</dt><dd>{stats.assessed}<small> из {stats.subtopicsTotal}</small></dd></div>
                <div><dt>Освоено</dt><dd>{stats.mastered}</dd></div>
                <div><dt>Нужно повторить</dt><dd className={stats.needsReview ? "is-warn" : ""}>{stats.needsReview}</dd></div>
                <div><dt>Уроков завершено</dt><dd>{recent?.lessons_completed ?? "…"}</dd></div>
                <div><dt>Последний результат</dt><dd>{lastTest ? `${Math.round((lastTest.score ?? 0) * 100)}%` : "—"}
                  {lastTest && <small> {lastTest.topic_name}</small>}</dd></div>
              </dl>
            </section>
            <section className="feed">
              <h3>Последние события</h3>
              {timeline.length === 0 ? <p className="cg-muted">Пока событий нет.</p> : (
                <ul>{timeline.map(ev => (
                  <li key={ev.id}><i className={`feed__dot feed__dot--${ev.type}`} />
                    <div><b>{ev.title}</b><small>{ev.detail} · {formatShortDate(ev.date)}</small></div></li>
                ))}</ul>
              )}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
