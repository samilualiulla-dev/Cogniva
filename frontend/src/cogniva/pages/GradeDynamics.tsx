import { Icon } from "../Icon";
import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Badge, Button, Card, EmptyState } from "../../design";
import { Tabs } from "../../design/components";
import { ApiError } from "../api";
import type { SubjectTree } from "../api";
import { KIND_LABEL } from "../gradeStats";
import { gradesApi } from "../gradesApi";
import type { Comparison, Dynamics, DynamicsPoint, Grade, GradeKind, Period } from "../gradesApi";
import { formatShortDate, parseApiDate, plural } from "../stats";

const PERIODS: { id: Period; label: string }[] = [
  { id: "7d", label: "7 дней" }, { id: "30d", label: "30 дней" }, { id: "term", label: "Четверть" },
  { id: "semester", label: "Полугодие" }, { id: "all", label: "Всё время" },
];
const SERIES_COLORS = ["#2563eb", "#0ea5e9", "#16a34a", "#d97706", "#7c3aed", "#db2777"];
const MAX_COMPARED = 6;
const HISTORY_LIMIT = 8;
const DAY = 86_400_000;

const pct = (v: number | null) => (v === null ? "—" : `${v}%`);
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const dayLabel = (t: number) => formatShortDate(new Date(t));
const fullDate = (iso: string) => parseApiDate(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });

/** Горизонтальная ось по времени с запасом по краям (иначе одна точка лежит на самой границе). */
function timeDomain(times: number[]): [number, number] {
  const min = Math.min(...times), max = Math.max(...times);
  const pad = Math.max(DAY, (max - min) * 0.05);
  return [min - pad, max + pad];
}

function PointTooltip({ active, payload }: { active?: boolean; payload?: { payload: DynamicsPoint & { t: number } }[] }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="pf-tip">
      <strong>{Math.round(p.percent * 10) / 10}%</strong>
      <div>{fullDate(p.date)}</div>
      <div>{p.title && p.title !== KIND_LABEL[p.kind] ? `${KIND_LABEL[p.kind]}: ${p.title}` : KIND_LABEL[p.kind]}</div>
      <div>Баллы: {fmt(p.score)} из {fmt(p.max_score)}</div>
    </div>
  );
}

export default function GradeDynamics({ subjects, grades, onAdd, fixedSubjectId, title = "Динамика успеваемости" }: {
  subjects: SubjectTree[]; grades: Grade[]; onAdd: (subjectId: number) => void;
  fixedSubjectId?: number; title?: string;   // fixedSubjectId: только этот предмет (страница предмета)
}) {
  const [subjectId, setSubjectId] = useState<number | null>(fixedSubjectId ?? null);
  const [period, setPeriod] = useState<Period>("all");
  const [kinds, setKinds] = useState<GradeKind[]>([]);
  const [compare, setCompare] = useState(false);
  const [dyn, setDyn] = useState<Dynamics | null>(null);
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [showAll, setShowAll] = useState(false);

  // по умолчанию открываем предмет с самой свежей оценкой, а если оценок нет совсем, первый предмет
  const defaultSubject = useMemo(() => {
    const latest = [...grades].sort((a, b) => b.date.localeCompare(a.date))[0];
    return subjects.find(s => s.id === latest?.subject_id)?.id ?? subjects[0]?.id ?? null;
  }, [grades, subjects]);
  const current = subjectId !== null && subjects.some(s => s.id === subjectId) ? subjectId : defaultSubject;
  const kindsKey = kinds.join(",");

  useEffect(() => {
    if (current === null) { setLoading(false); return; }
    let alive = true;
    setLoading(true);
    const job = compare
      ? gradesApi.compare(period).then(c => { if (alive) { setCmp(c); setError(""); } })
      : gradesApi.dynamics(current, period, kinds).then(d => { if (alive) { setDyn(d); setError(""); } });
    job.catch(e => { if (alive) setError(e instanceof ApiError ? e.message : "Не удалось загрузить динамику"); })
       .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // grades в зависимостях: после добавления или правки оценки график обновляется сам
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, period, kindsKey, compare, grades, retry]);

  const toggleKind = (k: GradeKind) => { setShowAll(false); setKinds(ks => (ks.includes(k) ? ks.filter(x => x !== k) : [...ks, k])); };
  const changeSubject = (id: number) => { setSubjectId(id); setKinds([]); setShowAll(false); };

  const points = useMemo(() => (dyn?.points ?? []).map(p => ({ ...p, t: parseApiDate(p.date).getTime() })), [dyn]);

  // сравнение: одна строка на дату, по колонке на предмет
  const compared = useMemo(() => {
    const list = [...(cmp?.subjects ?? [])].sort((a, b) => b.count - a.count).slice(0, MAX_COMPARED);
    const rows = new Map<number, Record<string, number>>();
    for (const s of list) for (const p of s.points) {
      const t = parseApiDate(p.date).getTime();
      rows.set(t, { ...(rows.get(t) ?? { t }), [`s${s.id}`]: p.percent });
    }
    return { list, rows: [...rows.values()].sort((a, b) => a.t - b.t), hidden: (cmp?.subjects.length ?? 0) - list.length };
  }, [cmp]);

  if (subjects.length === 0) {
    return <Card><EmptyState icon={<Icon name="chart" />} title="Нет предметов" description="Выйдите и войдите снова, предметы создадутся автоматически." /></Card>;
  }

  const empty = !compare && dyn !== null && dyn.count === 0;
  const filtered = period !== "all" || kinds.length > 0;
  const history = dyn ? [...dyn.points].reverse() : [];
  const shownHistory = showAll ? history : history.slice(0, HISTORY_LIMIT);

  return (
    <Card title={title}
          action={fixedSubjectId !== undefined
            ? <Button size="sm" onClick={() => onAdd(fixedSubjectId)}><Icon name="plus" size={14} /> Добавить оценку</Button>
            : <Button size="sm" variant={compare ? "primary" : "secondary"} onClick={() => setCompare(c => !c)}>
            {compare ? "Один предмет" : "Сравнить предметы"}</Button>}>
      <div className="pf-dyn-controls">
        {!compare && fixedSubjectId === undefined && (
          <label className="pf-field pf-dyn-subject">Предмет
            <select value={current ?? ""} onChange={e => changeSubject(Number(e.target.value))}>
              {subjects.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        <Tabs tabs={PERIODS} active={period} onChange={id => { setPeriod(id as Period); setShowAll(false); }} />
      </div>
      {(compare ? cmp : dyn) && <p className="pf-note pf-dyn-caption">{(compare ? cmp : dyn)?.period_label}</p>}

      {error && (
        <div className="pf-error" role="alert">
          {error} <Button size="sm" variant="ghost" onClick={() => setRetry(n => n + 1)}>Повторить</Button>
        </div>
      )}
      {loading && !error && <p className="cg-muted" role="status">Загрузка…</p>}

      {!error && !compare && dyn && !empty && (
        <>
          <div className="pf-dyn-kinds" role="group" aria-label="Тип работы">
            {dyn.by_kind.map(k => (
              <button key={k.kind} type="button" className="pf-chip" aria-pressed={kinds.includes(k.kind)}
                      onClick={() => toggleKind(k.kind)}>
                {KIND_LABEL[k.kind]} · {k.count} · {k.average_percent}%
              </button>
            ))}
          </div>

          <dl className="pf-stats">
            <div title="Сумма набранных баллов / сумма максимумов * 100 по показанным оценкам">
              <dt>Средний результат</dt><dd>{pct(dyn.average_percent)}</dd></div>
            <div><dt>Последняя оценка</dt><dd>{dyn.last ? `${fmt(dyn.last.score)}/${fmt(dyn.last.max_score)}` : "—"}</dd></div>
            <div><dt>Работ за период</dt><dd>{dyn.count}</dd></div>
            <div title="Разница между первой и последней оценкой периода">
              <dt>Изменение</dt>
              <dd>{dyn.change === null ? "—" : `${dyn.change > 0 ? "+" : ""}${dyn.change} п.п.`}</dd></div>
          </dl>

          <div className="pf-chart" role="img"
               aria-label={`График оценок по предмету ${dyn.subject.name}: ${dyn.count} ${plural(dyn.count, ["оценка", "оценки", "оценок"])}`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--border)" />
                <XAxis dataKey="t" type="number" scale="time" domain={timeDomain(points.map(p => p.t))}
                       tickFormatter={dayLabel} stroke="var(--text-faint)" tickCount={5} />
                <YAxis domain={[0, 100]} stroke="var(--text-faint)" unit="%" />
                <Tooltip content={<PointTooltip />} />
                <Line type="monotone" dataKey="percent" name="Оценка, %" stroke="var(--accent)" strokeWidth={2}
                      dot={{ r: 4, fill: "var(--accent)" }} activeDot={{ r: 6 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          {!dyn.enough_for_trend && (
            <p className="pf-note">Пока одна оценка. Линия динамики появится, когда будет хотя бы две.</p>
          )}

          <h4 className="pf-h4">История оценок</h4>
          <div className="pf-hist">
            {shownHistory.map(p => (
              <div key={p.id} className="pf-hist-row">
                <span>
                  {p.title || KIND_LABEL[p.kind]}
                  <span className="pf-row__meta">{fullDate(p.date)}{p.comment ? ` · ${p.comment}` : ""}</span>
                </span>
                <span className="pf-hist-row__right">
                  <Badge>{KIND_LABEL[p.kind]}</Badge>
                  <strong>{fmt(p.score)}/{fmt(p.max_score)} · {Math.round(p.percent)}%</strong>
                </span>
              </div>
            ))}
          </div>
          {history.length > HISTORY_LIMIT && (
            <Button size="sm" variant="ghost" onClick={() => setShowAll(v => !v)}>
              {showAll ? "Свернуть" : `Показать все (${history.length})`}
            </Button>
          )}
        </>
      )}

      {!error && empty && (
        <EmptyState icon={<Icon name="chart" />} title="Пока недостаточно оценок для отображения динамики"
                    description={filtered
                      ? "За выбранный период и тип работ оценок нет. Выберите другой период или добавьте оценку."
                      : "Добавьте первую оценку, и здесь появится график."}
                    action={<Button variant="gradient" onClick={() => current !== null && onAdd(current)}>Добавить оценку</Button>} />
      )}

      {!error && compare && cmp && (
        compared.list.length === 0 ? (
          <EmptyState icon={<Icon name="chart" />} title="Нет оценок для сравнения" description="За выбранный период оценок по предметам нет." />
        ) : (
          <>
            <div className="pf-chart" role="img" aria-label="Сравнение предметов по оценкам в процентах">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={compared.rows} margin={{ top: 8, right: 16, bottom: 0, left: -12 }}>
                  <CartesianGrid stroke="var(--border)" />
                  <XAxis dataKey="t" type="number" scale="time" domain={timeDomain(compared.rows.map(r => r.t))}
                         tickFormatter={dayLabel} stroke="var(--text-faint)" tickCount={5} />
                  <YAxis domain={[0, 100]} stroke="var(--text-faint)" unit="%" />
                  <Tooltip labelFormatter={(t) => dayLabel(Number(t))} formatter={(v) => `${v}%`} />
                  <Legend />
                  {compared.list.map((s, i) => (
                    <Line key={s.id} type="monotone" dataKey={`s${s.id}`} name={s.name} connectNulls
                          stroke={SERIES_COLORS[i % SERIES_COLORS.length]} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
            <p className="pf-note">{cmp.explanation}</p>
            <div className="pf-hist">
              {compared.list.map((s, i) => (
                <div key={s.id} className="pf-hist-row">
                  <span><span className="pf-dot" style={{ background: SERIES_COLORS[i % SERIES_COLORS.length] }} />{s.name}</span>
                  <strong>{pct(s.average_percent)} · {s.count} {plural(s.count, ["оценка", "оценки", "оценок"])}</strong>
                </div>
              ))}
            </div>
            {compared.hidden > 0 && (
              <p className="pf-note">Показаны {compared.list.length} предметов с наибольшим числом оценок, ещё {compared.hidden} скрыто.</p>
            )}
          </>
        )
      )}
    </Card>
  );
}
