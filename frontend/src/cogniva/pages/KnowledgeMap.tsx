import { useNavigate } from "react-router-dom";
import { Card, EmptyState, LEVEL_LABELS, Button, levelColor, masteryLevel } from "../../design";
import type { SubjectTree } from "../api";
import { QUESTION_KEYS } from "../stats";
import "./knowledgeMap.css";

/** Карта знаний: предмет → тема → подтема. Цвет и подпись берутся только из реального освоения (по тестам). */
export default function KnowledgeMap({ subjects }: { subjects: SubjectTree[] }) {
  const nav = useNavigate();
  const withTopics = subjects.filter(s => s.topics.some(t => t.subtopics.length));
  if (!withTopics.length) {
    return <Card><EmptyState icon="🗺️" title="Карта пока пуста" description="Добавьте предмет и темы в профиле — они появятся здесь."
      action={<Button variant="secondary" size="sm" onClick={() => nav("/profile")}>Открыть профиль</Button>} /></Card>;
  }
  return (
    <div className="kmap">
      <div className="section-title"><h2>Карта знаний</h2></div>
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
                  const ready = QUESTION_KEYS.has(st.key);
                  const pct = st.progress.mastery === null ? null : Math.round(st.progress.mastery * 100);
                  return (
                    <button key={st.id} className="kmap__node" style={{ borderColor: levelColor(lvl) }}
                      disabled={!ready} title={ready ? "Открыть тему" : "Диагностика для этой темы скоро"}
                      onClick={() => nav(`/learn?topic=${t.id}&subtopic=${st.id}`)}>
                      <i style={{ background: levelColor(lvl) }} />
                      <span className="kmap__name">{st.name}</span>
                      <span className="kmap__meta">{ready ? (pct === null ? LEVEL_LABELS.none : `${pct}% · ${LEVEL_LABELS[lvl]}`) : "скоро"}</span>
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
