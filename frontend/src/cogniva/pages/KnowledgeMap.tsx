import { useNavigate } from "react-router-dom";
import { Card, EmptyState, Button, levelColor, masteryLevel } from "../../design";
import type { MasteryLevel } from "../../design/mastery";
import { Icon } from "../Icon";
import type { SubjectTree } from "../api";
import { hasQuestions } from "../stats";
import "./knowledgeMap.css";

/** Статусы карты. «Освоено» — только при ≥85% и не менее 8 заданий (иначе «Хорошо»). */
const LEVEL_LABELS: Record<MasteryLevel, string> = {
  none: "Не оценено", beginning: "Нужно повторить", developing: "Развивается", good: "Хорошо", mastered: "Освоено",
};

/** Карта знаний: предмет → тема → подтема. Цвет и подпись берутся только из реального освоения (по тестам). */
export default function KnowledgeMap({ subjects }: { subjects: SubjectTree[] }) {
  const nav = useNavigate();
  const withTopics = subjects.filter(s => s.topics.some(t => t.subtopics.length));
  if (!withTopics.length) {
    return <Card><EmptyState icon={<Icon name="map" />} title="Карта пока пуста" description="Добавьте предмет и темы в профиле — они появятся здесь."
      action={<Button variant="secondary" size="sm" onClick={() => nav("/profile")}>Открыть профиль</Button>} /></Card>;
  }
  return (
    <div className="kmap">
      <header className="page-head"><h1>Карта знаний</h1>
        <p className="cg-muted">Предмет → тема → подтема. Цвет показывает освоение по тестам Cogniva. «Освоено» ставится только при 85% и не менее 8 заданиях.</p></header>
      <div className="kmap__legend" aria-label="Легенда">
        {(["none", "beginning", "developing", "good", "mastered"] as const).map(l => (
          <span key={l}><i style={{ background: levelColor(l) }} />{LEVEL_LABELS[l]}</span>
        ))}
      </div>
      {withTopics.map(s => (
        <Card key={s.id} title={s.name}>
          {s.topics.filter(t => t.subtopics.length).map(t => (
            <section key={t.id} className="kmap__topic">
              <h4>{t.name}</h4>
              <div className="kmap__nodes">
                {t.subtopics.map(st => {
                  const lvl = masteryLevel(st.progress.mastery, st.progress.tasks_done);
                  const ready = hasQuestions(st);
                  const pct = st.progress.mastery === null ? null : Math.round(st.progress.mastery * 100);
                  return (
                    <button key={st.id} className="kmap__node" style={{ borderColor: levelColor(lvl) }}
                      title={ready ? "Открыть тему" : "Откройте тему, чтобы ИИ составил диагностику"}
                      onClick={() => nav(`/topic/${t.id}`)}>
                      <i style={{ background: levelColor(lvl) }} />
                      <span className="kmap__name">{st.name}</span>
                      <span className="kmap__meta">{ready ? (pct === null ? LEVEL_LABELS.none : `${pct}% · ${LEVEL_LABELS[lvl]}`) : "нет теста · можно составить с ИИ"}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </Card>
      ))}
    </div>
  );
}
