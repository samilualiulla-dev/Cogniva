"""Тесты, которые составляет ИИ (Gemini).

ИИ только ПРИДУМЫВАЕТ вопросы. Верный ответ хранится в базе и проверяется кодом (checker.py),
как у вопросов из банка. Чтобы отсечь ошибки ИИ, вторым запросом ИИ решает свои же вопросы
без ключа; вопрос сохраняется, только если ответ совпал с ключом."""
import math
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.ai import provider
from app.database.connection import Base, get_db
from app.database.models import Student, Subject, Subtopic, Topic
from app.deps import current_student
from app.diagnostics.question_bank import Question

router = APIRouter(prefix="/api/ai-tests", tags=["ai-tests"])

MIN_VALID = 4          # меньше проверенных вопросов — тест не создаём
PREFIX = "ai:"         # bank_id сгенерированных вопросов: "ai:<id>"


class GeneratedQuestion(Base):
    __tablename__ = "generated_questions"
    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("students.id"), index=True)
    topic_id: Mapped[int] = mapped_column(ForeignKey("topics.id"), index=True)
    subtopic_key: Mapped[str] = mapped_column(String(60))
    qtype: Mapped[str] = mapped_column(String(20))          # choice | numeric
    difficulty: Mapped[int] = mapped_column(Integer, default=2)
    text: Mapped[str] = mapped_column(Text)
    options: Mapped[list] = mapped_column(JSON, default=list)
    answer: Mapped[float] = mapped_column(Float)
    tolerance: Mapped[float] = mapped_column(Float, default=0.0)
    unit: Mapped[str] = mapped_column(String(30), default="")
    explanation: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


def to_question(row: GeneratedQuestion) -> Question:
    return Question(id=f"{PREFIX}{row.id}", subtopic_key=row.subtopic_key, qtype=row.qtype,
                    difficulty=row.difficulty, text=row.text, options=tuple(row.options or ()),
                    answer=int(row.answer) if row.qtype == "choice" else row.answer,
                    tolerance=row.tolerance, unit=row.unit, explanation=row.explanation)


def pool_for(db: Session, student_id: int, topic_id: int) -> list[Question]:
    rows = db.query(GeneratedQuestion).filter_by(student_id=student_id, topic_id=topic_id).all()
    return [to_question(r) for r in rows]


def get_generated(db: Session, bank_id: str) -> Question:
    row = db.get(GeneratedQuestion, int(bank_id[len(PREFIX):]))
    if row is None:
        raise KeyError(bank_id)
    return to_question(row)


# ---------------------------------------------------------------- генерация
SYSTEM = """Ты составляешь диагностические тесты для школьников на русском языке.
Верни ТОЛЬКО JSON без пояснений, строго такого вида:
{"subtopics": [{"name": "короткое название подтемы", "description": "одно предложение"}],
 "questions": [{"subtopic": "название подтемы из списка", "type": "choice" или "numeric", "difficulty": 1|2|3,
   "text": "условие", "options": ["вариант", ...], "answer": 0, "unit": "", "explanation": "краткое решение"}]}
Правила:
- type "choice": ровно 4 разных варианта, "answer" — номер верного варианта с нуля. Неверные варианты — типичные ошибки учеников.
- type "numeric": "options" пустой, "answer" — число (точка как разделитель), "unit" — единица измерения или "".
- У каждого вопроса ровно один однозначно верный ответ. Не используй «все варианты верны» и подобное.
- Условие самодостаточно: все нужные числа даны в тексте, без рисунков.
- Уровень сложности соответствует классу ученика. Перемешивай сложность 1, 2 и 3.
- Распредели вопросы по подтемам примерно поровну."""

SOLVER = """Реши вопросы теста. Верни ТОЛЬКО JSON: {"answers": [ответ на вопрос 1, ответ на вопрос 2, ...]}.
Для вопроса с вариантами ответ — номер верного варианта с нуля. Для числового — число."""


class GenerateIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    topic_id: int | None = None                 # существующая тема
    subject_id: int | None = None               # или новая тема в предмете
    topic_name: str | None = Field(None, max_length=100)
    focus: str = Field("", max_length=300)      # пожелания: «только задачи», «про закон Кулона»...
    count: int = Field(8, ge=4, le=12)


def _clean(q: dict, subtopics: set[str]) -> dict | None:
    """Строгая проверка структуры вопроса от ИИ. Неподходящий вопрос — None."""
    try:
        text = str(q.get("text", "")).strip()
        sub = str(q.get("subtopic", "")).strip()
        qtype = q.get("type")
        diff = min(3, max(1, int(q.get("difficulty", 2))))
        if len(text) < 10 or len(text) > 600 or sub not in subtopics:
            return None
        if qtype == "choice":
            opts = [str(o).strip() for o in q.get("options", [])]
            if not 3 <= len(opts) <= 5 or any(not o or len(o) > 200 for o in opts) or len(set(opts)) != len(opts):
                return None
            ans = int(q.get("answer"))
            if not 0 <= ans < len(opts):
                return None
            return {"subtopic": sub, "qtype": "choice", "difficulty": diff, "text": text, "options": opts,
                    "answer": float(ans), "tolerance": 0.0, "unit": "", "explanation": str(q.get("explanation", ""))[:600]}
        if qtype == "numeric":
            ans = float(str(q.get("answer")).replace(",", "."))
            if not math.isfinite(ans):
                return None
            tol = max(0.01, abs(ans) * 0.02)          # 2% — на округление
            return {"subtopic": sub, "qtype": "numeric", "difficulty": diff, "text": text, "options": [],
                    "answer": ans, "tolerance": tol, "unit": str(q.get("unit", ""))[:30],
                    "explanation": str(q.get("explanation", ""))[:600]}
    except (TypeError, ValueError):
        return None
    return None


def _agrees(q: dict, solved) -> bool:
    try:
        if q["qtype"] == "choice":
            return int(solved) == int(q["answer"])
        return abs(float(str(solved).replace(",", ".")) - q["answer"]) <= q["tolerance"]
    except (TypeError, ValueError):
        return False


def _ask_json(ai: provider.AIProvider, system: str, text: str, max_tokens: int) -> dict:
    """Просим у ИИ строго JSON (Gemini умеет отвечать в этом формате). Другие провайдеры — обычный текст."""
    msgs = [{"role": "user", "content": text}]
    try:
        raw = ai.complete(system, msgs, max_tokens, json_mode=True)
    except TypeError:
        raw = ai.complete(system, msgs, max_tokens)
    return provider.parse_json_object(raw)


def _verify(ai: provider.AIProvider, qs: list[dict]) -> list[dict]:
    """ИИ решает вопросы без ключа. Оставляем только совпавшие с ключом."""
    lines = []
    for i, q in enumerate(qs, 1):
        opts = "".join(f"\n  {j}) {o}" for j, o in enumerate(q["options"]))
        lines.append(f"{i}. {q['text']}{opts}" + (f" (ответ в {q['unit']})" if q["unit"] else ""))
    data = _ask_json(ai, SOLVER, "\n".join(lines), 1200)
    answers = data.get("answers", [])
    return [q for i, q in enumerate(qs) if i < len(answers) and _agrees(q, answers[i])]


def generate(ai: provider.AIProvider, *, subject: str, topic: str, grade: int, count: int,
             subtopics: list[str], focus: str) -> tuple[list[dict], list[dict]]:
    """Возвращает (подтемы, проверенные вопросы)."""
    ask = (f"Предмет: {subject}. Тема: {topic}. Класс: {grade}.\n"
           + (f"Подтемы (используй именно эти названия): {'; '.join(subtopics)}.\n" if subtopics
              else "Сначала выдели 3–5 подтем этой темы.\n")
           + (f"Пожелания ученика: {focus}\n" if focus else "")
           + f"Составь {count + 3} вопросов (часть отсеется при проверке).")
    data = _ask_json(ai, SYSTEM, ask, 4000)
    subs = subtopics or [str(s.get("name", "")).strip()[:100] for s in data.get("subtopics", []) if s.get("name")]
    descr = {str(s.get("name", "")).strip()[:100]: str(s.get("description", ""))[:300] for s in data.get("subtopics", [])}
    clean = [c for c in (_clean(q, set(subs)) for q in data.get("questions", [])) if c]
    seen, unique = set(), []
    for c in clean:
        if c["text"].lower() not in seen:
            seen.add(c["text"].lower()); unique.append(c)
    verified = _verify(ai, unique) if unique else []
    return [{"name": s, "description": descr.get(s, "")} for s in subs], verified[:count]


@router.post("/generate", status_code=201)
def generate_test(data: GenerateIn, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    from app.academics.subjects import owned_subject, owned_topic
    ai = provider.get_provider()
    if ai is None:
        raise HTTPException(503, "Составлять тесты может только ИИ. Добавьте GEMINI_API_KEY в backend/.env и перезапустите сервер.")

    if data.topic_id is not None:
        topic = owned_topic(db, student, data.topic_id)
        subject = db.get(Subject, topic.subject_id)
    else:
        if data.subject_id is None or not data.topic_name:
            raise HTTPException(422, "Укажите предмет и название темы")
        subject = owned_subject(db, student, data.subject_id)
        topic = next((t for t in subject.topics if t.name.lower() == data.topic_name.lower()), None)
        if topic is None:
            topic = Topic(subject_id=subject.id, name=data.topic_name)
            db.add(topic); db.flush()

    existing = list(topic.subtopics)
    try:
        subs, qs = generate(ai, subject=subject.name, topic=topic.name, grade=student.grade_level, count=data.count,
                            subtopics=[s.name for s in existing], focus=data.focus)
    except provider.AIUnavailable:
        db.rollback()
        raise HTTPException(502, "ИИ сейчас недоступен. Попробуйте ещё раз через минуту.")
    except ValueError:
        db.rollback()
        raise HTTPException(502, "ИИ вернул ответ в неверном формате. Попробуйте ещё раз.")
    if len(qs) < MIN_VALID:
        db.rollback()
        raise HTTPException(502, f"ИИ составил слишком мало проверенных вопросов ({len(qs)}). Попробуйте ещё раз "
                                 "или уточните тему.")

    by_name = {s.name: s for s in existing}
    for s in subs:                                   # новые подтемы, по которым есть вопросы
        if s["name"] not in by_name and any(q["subtopic"] == s["name"] for q in qs):
            st = Subtopic(topic_id=topic.id, name=s["name"], description=s["description"])
            db.add(st); db.flush()
            by_name[st.name] = st
    for st in by_name.values():
        if not st.key:
            st.key = f"custom_{st.id}"
    for q in qs:
        db.add(GeneratedQuestion(student_id=student.id, topic_id=topic.id, subtopic_key=by_name[q["subtopic"]].key,
                                 qtype=q["qtype"], difficulty=q["difficulty"], text=q["text"], options=q["options"],
                                 answer=q["answer"], tolerance=q["tolerance"], unit=q["unit"], explanation=q["explanation"]))
    db.commit()
    total = db.query(GeneratedQuestion).filter_by(student_id=student.id, topic_id=topic.id).count()
    return {"topic_id": topic.id, "subject_id": subject.id, "topic_name": topic.name,
            "created": len(qs), "total_ai_questions": total}
