import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge, Button } from "../../design";
import { aiStatus, sendMessage } from "../../scene-lab/api";
import SceneWorkspace from "../../scene-lab/SceneWorkspace";
import type { LessonData } from "../../scene-lab/types";
import type { TopicNode } from "../api";
import { Icon } from "../Icon";
import { REFERENCE, type Reference } from "../lessonContent";

const APPROACH: Record<string, string> = {
  mathematical: "С формулами", visual: "Наглядно", step_by_step: "По шагам", analogy: "Аналогия",
  interactive: "Эксперимент", comparative: "Сравнение", practical: "Практика",
};
const QUICK: [string, string, string][] = [
  ["Объясни проще", "simpler", "Объясни проще"],
  ["Другой пример", "example", "Приведи ещё один пример"],
  ["Через формулы", "math", "Объясни с формулами"],
  ["Аналогия", "analogy", "Приведи аналогию"],
];

type Part =
  | { kind: "intro" }
  | { kind: "step"; i: number }
  | { kind: "ref"; key: string; ref: Reference; name: string }
  | { kind: "practice" };

function RefGraph({ g }: { g: NonNullable<Reference["graph"]> }) {
  return (
    <figure className="lesson__graph">
      <figcaption>{g.title}</figcaption>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={g.points} margin={{ top: 8, right: 16, bottom: 18, left: 0 }}>
          <CartesianGrid stroke="var(--border)" />
          <XAxis dataKey="x" type="number" domain={["dataMin", "dataMax"]} tick={{ fontSize: 12, fill: "var(--text-muted)" }}
            label={{ value: g.x, position: "insideBottomRight", offset: -8, fontSize: 12, fill: "var(--text-muted)" }} />
          <YAxis tick={{ fontSize: 12, fill: "var(--text-muted)" }} width={40}
            label={{ value: g.y, angle: -90, position: "insideLeft", fontSize: 12, fill: "var(--text-muted)" }} />
          <Tooltip formatter={(v: number) => [v, g.y]} labelFormatter={l => `${g.x}: ${l}`} />
          <Line dataKey="y" stroke="var(--accent)" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
      <p className="cg-muted">{g.note}</p>
    </figure>
  );
}

/** Урок: короткие части по одной на экране, опорный конспект, практика, 3D-модель и ИИ-репетитор рядом. */
export default function LessonView({ lesson: initial, topic, subjectName, onFinish, onExit }: {
  lesson: LessonData; topic: TopicNode; subjectName: string; onFinish: () => void; onExit: () => void;
}) {
  const [lesson, setLesson] = useState(initial);
  const [idx, setIdx] = useState(0);
  const [reveal, setReveal] = useState<Record<number, boolean>>({});
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ai, setAi] = useState<boolean | null>(null);
  useEffect(() => { aiStatus().then(s => setAi(s.mode === "ai")).catch(() => setAi(null)); }, []);

  const focus: string[] = (lesson.plan as unknown as { focus_subtopics?: string[] }).focus_subtopics ?? [];
  const parts = useMemo<Part[]>(() => {
    const keys = (focus.length ? focus : topic.subtopics.map(s => s.key)).filter(k => REFERENCE[k]);
    return [
      { kind: "intro" },
      ...lesson.plan.steps.map((_, i) => ({ kind: "step" as const, i })),
      ...keys.map(k => ({ kind: "ref" as const, key: k, ref: REFERENCE[k], name: topic.subtopics.find(s => s.key === k)?.name ?? k })),
      { kind: "practice" },
    ];
  }, [lesson.plan.steps, focus.join(","), topic.subtopics]);   // eslint-disable-line react-hooks/exhaustive-deps
  const part = parts[Math.min(idx, parts.length - 1)];
  const label = (p: Part) => p.kind === "intro" ? "Введение" : p.kind === "step" ? lesson.plan.steps[p.i].title
    : p.kind === "ref" ? `Конспект: ${p.name}` : "Практика";

  async function ask(t: string, intent: string) {
    if (!t.trim() || busy) return;
    setBusy(true); setError("");
    try {
      const r = await sendMessage(lesson.id, t, intent);
      setLesson(l => ({ ...l, messages: [...l.messages, { role: "user", content: t }, { role: "assistant", content: r.reply, mode: r.mode }] }));
      setText("");
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  const refs = parts.filter((p): p is Extract<Part, { kind: "ref" }> => p.kind === "ref");

  return (
    <div className="lesson">
      <header className="lesson__head">
        <div>
          <div className="cg-muted">{subjectName} · Урок</div>
          <h1>{topic.name}</h1>
        </div>
        {ai !== null && <Badge tone={ai ? "success" : "warning"} dot>{ai ? "ИИ подключён" : "Демо-режим без ИИ"}</Badge>}
      </header>

      <div className="lesson__progress">
        <span>Часть {idx + 1} из {parts.length}: <b>{label(part)}</b></span>
        <div className="quiz__bar"><span style={{ width: `${((idx + 1) / parts.length) * 100}%` }} /></div>
      </div>

      <div className="lesson__grid">
        <main className="lesson__main">
          {lesson.note && <p className="lesson__note"><Icon name="alert" size={16} /> {lesson.note}</p>}

          {part.kind === "intro" && (
            <section className="lesson__part">
              <h2>Цели урока</h2>
              <ul className="lesson__goals">
                {(refs.length ? refs.map(r => r.ref.goal) : lesson.plan.steps.map(s => s.title)).map((g, i) => (
                  <li key={i}><Icon name="check" size={16} />{g}</li>
                ))}
              </ul>
              <div className="lesson__why"><b>Почему урок построен так</b><p>{lesson.plan.rationale}</p></div>
            </section>
          )}

          {part.kind === "step" && (
            <section className="lesson__part">
              <div className="cg-row"><h2 style={{ margin: 0 }}>{lesson.plan.steps[part.i].title}</h2>
                <Badge tone="accent">{APPROACH[lesson.plan.steps[part.i].approach] ?? lesson.plan.steps[part.i].approach}</Badge></div>
              <p className="lesson__text">{lesson.plan.steps[part.i].content}</p>
            </section>
          )}

          {part.kind === "ref" && (
            <section className="lesson__part">
              <h2>{part.name}</h2>
              <p className="lesson__text">{part.ref.definition}</p>
              <div className="lesson__formula">{part.ref.formula}</div>
              <dl className="lesson__vars">{part.ref.variables.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
              <div className="lesson__example">
                <b>Пример.</b> {part.ref.example.task}
                <ol>{part.ref.example.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                <div>Ответ: <b>{part.ref.example.answer}</b></div>
              </div>
              {part.ref.graph && <RefGraph g={part.ref.graph} />}
            </section>
          )}

          {part.kind === "practice" && (
            <section className="lesson__part">
              <h2>Практика</h2>
              <p className="cg-muted">Решите сами, потом откройте подсказку или ответ.</p>
              {[...lesson.plan.checkpoints.map(c => ({ q: c.question, a: c.hint, label: "Подсказка" })),
                ...refs.map(r => ({ q: r.ref.practice.q, a: r.ref.practice.answer, label: "Ответ" }))].map((t, i) => (
                <div key={i} className="lesson__task">
                  <p><b>{i + 1}.</b> {t.q}</p>
                  {t.a && (reveal[i]
                    ? <p className="lesson__answer">{t.a}</p>
                    : <button className="quiz__link" onClick={() => setReveal(r => ({ ...r, [i]: true }))}>{t.label}</button>)}
                </div>
              ))}
              <div className="lesson__final">
                <p>Готовы проверить себя? Итоговый тест покажет, что изменилось после урока.</p>
                <Button size="lg" onClick={onFinish}>Пройти итоговый тест</Button>
              </div>
            </section>
          )}

          <div className="lesson__nav">
            <Button variant="ghost" onClick={() => (idx === 0 ? onExit() : setIdx(idx - 1))}>
              <Icon name="back" size={16} /> {idx === 0 ? "К теме" : "Назад"}</Button>
            {idx < parts.length - 1 && <Button onClick={() => setIdx(idx + 1)}>Далее <Icon name="arrow" size={16} /></Button>}
          </div>
        </main>

        <aside className="lesson__side">
          <section className="lesson__panel">
            <h3><Icon name="cube" size={18} /> Модель</h3>
            <SceneWorkspace scene={lesson.scene} />
          </section>
          <section className="lesson__panel lesson__tutor">
            <h3><Icon name="chat" size={18} /> ИИ-репетитор</h3>
            <div className="tutor__msgs">
              {lesson.messages.length === 0 && <p className="cg-muted">Не понятно? Спросите или выберите, как объяснить иначе.</p>}
              {lesson.messages.map((m, i) => <div key={i} className={`tutor__msg tutor__msg--${m.role}`}>{m.content}</div>)}
              {busy && <div className="tutor__msg tutor__msg--assistant tutor__typing"><span /><span /><span /></div>}
            </div>
            <div className="tutor__quick">
              {QUICK.map(([l, intent, q]) => <button key={intent} disabled={busy} onClick={() => ask(q, intent)}>{l}</button>)}
            </div>
            <form className="tutor__input" onSubmit={e => { e.preventDefault(); void ask(text, "free"); }}>
              <input className="cg-input" value={text} onChange={e => setText(e.target.value)} placeholder="Ваш вопрос по теме" />
              <Button type="submit" disabled={busy || !text.trim()}>Спросить</Button>
            </form>
            {error && <p className="t-error">{error}</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}
