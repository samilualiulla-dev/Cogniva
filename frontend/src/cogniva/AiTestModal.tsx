import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Modal } from "../design";
import { ApiError, request, type SubjectTree } from "./api";
import { useData } from "./data";
import { Icon } from "./Icon";

interface Generated { topic_id: number; subject_id: number; topic_name: string; created: number; total_ai_questions: number }

const STAGES = ["Подбираем подтемы", "Составляем вопросы", "ИИ решает их заново, чтобы отсеять ошибки", "Сохраняем тест"];

/** Окно «Составить тест с ИИ». Вопросы придумывает Gemini, ответы потом проверяет система. */
export default function AiTestModal({ subjects, subjectId, topicId, topicName = "", onClose }: {
  subjects: SubjectTree[]; subjectId?: number; topicId?: number; topicName?: string; onClose: () => void;
}) {
  const nav = useNavigate();
  const { reload } = useData();
  const fixedTopic = topicId !== undefined;
  const [subject, setSubject] = useState<number | "">(subjectId ?? subjects.find(s => s.name === "Физика")?.id ?? subjects[0]?.id ?? "");
  const [name, setName] = useState(topicName);
  const [focus, setFocus] = useState("");
  const [count, setCount] = useState(8);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {                      // подписи этапов, пока ждём ответ ИИ (20–60 секунд)
    if (!busy) return;
    setStage(0);
    const id = setInterval(() => setStage(s => Math.min(s + 1, STAGES.length - 1)), 9000);
    return () => clearInterval(id);
  }, [busy]);

  const valid = fixedTopic || (subject !== "" && name.trim().length >= 2);

  async function submit() {
    if (!valid || busy) return;
    setBusy(true); setError("");
    try {
      const body = fixedTopic ? { topic_id: topicId, focus, count } : { subject_id: subject, topic_name: name.trim(), focus, count };
      const r = await request<Generated>("/api/ai-tests/generate", { method: "POST", body: JSON.stringify(body) });
      await reload();
      onClose();
      nav(`/topic/${r.topic_id}?start=diagnostic`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Не удалось составить тест. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={busy ? () => undefined : onClose} title="Составить тест с ИИ"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Отмена</Button>
        <Button onClick={() => void submit()} disabled={!valid || busy} loading={busy}><Icon name="spark" size={16} /> Составить тест</Button>
      </>}>
      <div className="aitest">
        {fixedTopic ? (
          <p className="aitest__topic"><Icon name="book" size={16} /> Тема: <b>{topicName}</b></p>
        ) : (<>
          <label>Предмет
            <select className="cg-input" value={subject} disabled={subjectId !== undefined || busy}
              onChange={e => setSubject(Number(e.target.value))}>
              {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label>Тема
            <input className="cg-input" value={name} onChange={e => setName(e.target.value)} disabled={busy}
              placeholder="Например: Электростатика" maxLength={100} autoFocus />
          </label>
        </>)}
        <label>Пожелания <small className="cg-muted">(необязательно)</small>
          <input className="cg-input" value={focus} onChange={e => setFocus(e.target.value)} disabled={busy}
            placeholder="Например: больше задач с расчётами, про закон Кулона" maxLength={300} />
        </label>
        <div className="aitest__count">
          <span>Вопросов</span>
          <div className="seg" role="group" aria-label="Количество вопросов">
            {[6, 8, 10, 12].map(n => <button key={n} type="button" aria-pressed={count === n} disabled={busy} onClick={() => setCount(n)}>{n}</button>)}
          </div>
        </div>
        {busy ? (
          <p className="aitest__wait"><span className="aitest__spin" />{STAGES[stage]}… Обычно это 20–60 секунд.</p>
        ) : (
          <p className="cg-muted aitest__hint">Вопросы придумывает ИИ, а ответы проверяет система по сохранённому ключу. Вопросы, которые ИИ не смог
            решить одинаково дважды, отбрасываются. Результат попадёт в профиль, как у обычной диагностики.</p>
        )}
        {error && <p className="t-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
