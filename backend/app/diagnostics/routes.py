"""API диагностики: начать тест -> отвечать на вопросы -> завершить."""
from datetime import datetime
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.academics.subjects import owned_topic
from app.database.connection import get_db
from app.database.models import DiagnosticTest, Student, StudentAnswer, Subject, TestQuestion, Topic
from app.deps import current_student
from app.diagnostics.checker import check_answer
from app.diagnostics.evaluator import FinishedError, NoAnswersError, finish_test
from app.diagnostics.ai_questions import PREFIX as AI_PREFIX, get_generated
from app.diagnostics.question_bank import get_question
from app.diagnostics.test_generator import NoQuestionsError, add_next_question, create_test
from app.diagnostics.text_evaluator import evaluate_text

router = APIRouter(prefix="/api/tests", tags=["diagnostics"])


class TestStart(BaseModel):
    topic_id: int
    kind: Literal["diagnostic", "post_lesson"] = "diagnostic"
    restart: bool = False        # True: отменить незавершённую попытку и начать новую


class AnswerIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    question_id: int
    answer: str = Field(min_length=1, max_length=2000)
    expected_number: Optional[int] = None   # защита от устаревшей вкладки: номер вопроса, который видит ученик


def _owned_test(db: Session, student: Student, test_id: int) -> DiagnosticTest:
    t = db.get(DiagnosticTest, test_id)
    if not t or t.student_id != student.id:
        raise HTTPException(404, "Тест не найден")
    return t


def _public(tq: TestQuestion) -> dict:
    """Ученик получает ТОЛЬКО условие: без верного ответа, типов ошибок и пояснений."""
    return {"id": tq.id, "number": tq.order + 1, "qtype": tq.qtype, "difficulty": tq.difficulty, **tq.payload}


def _state(db: Session, test: DiagnosticTest) -> dict:
    qs = db.query(TestQuestion).filter_by(test_id=test.id).order_by(TestQuestion.order).all()
    done = {a.question_id for a in db.query(StudentAnswer).filter(StudentAnswer.question_id.in_([q.id for q in qs]))}
    open_q = next((q for q in qs if q.id not in done), None)
    answers = {a.question_id: a for a in db.query(StudentAnswer).filter(StudentAnswer.question_id.in_([q.id for q in qs]))}
    given = []
    for q in qs:                      # ранее данные ответы (без верного ответа и без отметки «верно/неверно»)
        a = answers.get(q.id)
        if not a:
            continue
        shown = a.answer
        opts = q.payload.get("options") or []
        if q.qtype == "choice" and a.answer.isdigit() and int(a.answer) < len(opts):
            shown = opts[int(a.answer)]
        elif q.qtype == "numeric" and q.payload.get("unit"):
            shown = f"{a.answer} {q.payload['unit']}"
        given.append({"number": q.order + 1, "text": q.payload.get("text", ""), "answer": shown})
    state = {"test_id": test.id, "topic_id": test.topic_id, "kind": test.kind, "status": test.status,
             "answers": given,
             "total": test.result["length"], "answered": len(done),
             "started_at": test.started_at.isoformat(),
             "last_activity": test.result.get("last_activity") or test.started_at.isoformat(),
             "question": _public(open_q) if open_q and test.status == "in_progress" else None}
    if test.status == "finished":
        state["result"] = test.result
    return state


def _touch(test: DiagnosticTest) -> None:
    """Время последнего действия хранится внутри result (JSON): схема БД не меняется."""
    test.result = {**test.result, "last_activity": datetime.utcnow().isoformat()}


def _active(db: Session, student: Student, topic_id: int, kind: str) -> Optional[DiagnosticTest]:
    return (db.query(DiagnosticTest)
            .filter_by(student_id=student.id, topic_id=topic_id, kind=kind, status="in_progress")
            .order_by(DiagnosticTest.id.desc()).first())


@router.get("/active")
def active_test(topic_id: int, kind: Literal["diagnostic", "post_lesson"] = "diagnostic",
                student: Student = Depends(current_student), db: Session = Depends(get_db)):
    """Незавершённая попытка по теме или {"active": null}."""
    owned_topic(db, student, topic_id)
    t = _active(db, student, topic_id, kind)
    return {"active": _state(db, t) if t else None}


@router.get("/unfinished")
def unfinished_tests(student: Student = Depends(current_student), db: Session = Depends(get_db)):
    """Все незавершённые попытки ученика (для блока «Продолжить» на главной). Новые сверху."""
    rows = (db.query(DiagnosticTest, Topic, Subject)
            .join(Topic, Topic.id == DiagnosticTest.topic_id)
            .join(Subject, Subject.id == Topic.subject_id)
            .filter(DiagnosticTest.student_id == student.id, DiagnosticTest.status == "in_progress")
            .order_by(DiagnosticTest.id.desc()).limit(10).all())
    out = []
    for t, topic, subj in rows:
        st = _state(db, t)
        out.append({"test_id": t.id, "topic_id": topic.id, "topic_name": topic.name, "kind": t.kind,
                    "subject_id": subj.id, "subject_name": subj.name,
                    "answered": st["answered"], "total": st["total"], "last_activity": st["last_activity"]})
    return out


@router.get("/history")
def history(topic_id: Optional[int] = None, subject_id: Optional[int] = None,
            kind: Optional[Literal["diagnostic", "post_lesson"]] = None,
            student: Student = Depends(current_student), db: Session = Depends(get_db)):
    """Завершённые попытки (новые сверху) с итогами. Отменённые и незавершённые в историю не попадают."""
    q = (db.query(DiagnosticTest, Topic, Subject)
         .join(Topic, Topic.id == DiagnosticTest.topic_id)
         .join(Subject, Subject.id == Topic.subject_id)
         .filter(DiagnosticTest.student_id == student.id, DiagnosticTest.status == "finished"))
    if topic_id is not None:
        q = q.filter(DiagnosticTest.topic_id == topic_id)
    if subject_id is not None:
        q = q.filter(Subject.id == subject_id)
    if kind is not None:
        q = q.filter(DiagnosticTest.kind == kind)
    out = []
    for t, topic, subj in q.order_by(DiagnosticTest.id.desc()).limit(50):
        r = t.result or {}
        subs = r.get("subtopics", [])
        correct = sum(x.get("correct", 0) for x in subs)
        out.append({"test_id": t.id, "topic_id": t.topic_id, "topic_name": topic.name,
                    "subject_id": subj.id, "subject_name": subj.name, "kind": t.kind,
                    "finished_at": t.finished_at.isoformat() if t.finished_at else None,
                    "score": r.get("score"), "answered": r.get("answered"), "total": r.get("length"),
                    "correct": correct, "incorrect": (r.get("answered") or 0) - correct,
                    "incomplete": r.get("incomplete", False),
                    "weak_subtopics": r.get("weak_subtopics", []),
                    "subtopics": [{"key": x["key"], "name": x["name"], "correct": x["correct"], "total": x["total"],
                                   "accuracy": x["accuracy"], "mastery_after": x["mastery_after"],
                                   "misconceptions": [m.get("label", "") for m in x.get("misconceptions", [])]}
                                  for x in subs],
                    "recommendation": r.get("recommendation", "")})
    return out


@router.post("", status_code=201)
def start_test(data: TestStart, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    topic = owned_topic(db, student, data.topic_id)
    old = _active(db, student, topic.id, data.kind)
    if old and not data.restart:        # новую попытку автоматически не начинаем
        raise HTTPException(409, {"code": "unfinished_exists",
                                  "message": "Есть незавершённая попытка", "attempt": _state(db, old)})
    try:
        test = create_test(db, student, topic, data.kind)
    except NoQuestionsError:
        raise HTTPException(422, "Для этой темы пока нет диагностических вопросов")
    if old:                             # старую помечаем отменённой, ответы остаются в ней и не смешиваются
        old.status = "abandoned"
        old.finished_at = datetime.utcnow()
    db.commit()
    return _state(db, test)


@router.get("/{test_id}")
def get_test(test_id: int, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    return _state(db, _owned_test(db, student, test_id))


@router.post("/{test_id}/answers")
def submit_answer(test_id: int, data: AnswerIn, student: Student = Depends(current_student),
                  db: Session = Depends(get_db)):
    test = _owned_test(db, student, test_id)
    if test.status == "abandoned":
        raise HTTPException(409, "Эта попытка отменена: начата новая")
    if test.status != "in_progress":
        raise HTTPException(409, "Тест уже завершён")
    if data.expected_number is not None:
        n_done = db.query(StudentAnswer).join(TestQuestion, TestQuestion.id == StudentAnswer.question_id) \
            .filter(TestQuestion.test_id == test.id).count()
        if data.expected_number != n_done + 1:
            raise HTTPException(409, "Состояние теста изменилось в другой вкладке. Обновите страницу")
    tq = db.get(TestQuestion, data.question_id)
    if not tq or tq.test_id != test.id:
        raise HTTPException(404, "Вопрос не найден")
    if db.query(StudentAnswer).filter_by(question_id=tq.id).first():
        raise HTTPException(409, "На этот вопрос уже отвечено")
    q = get_generated(db, tq.bank_id) if tq.bank_id.startswith(AI_PREFIX) else get_question(tq.bank_id)
    if q.qtype == "text":
        ev = evaluate_text(q, data.answer)
        row = StudentAnswer(question_id=tq.id, answer=data.answer, is_correct=ev["score"] >= 0.99,
                            score=ev["score"], evaluation=ev)
    else:
        try:
            res = check_answer(q, data.answer)
        except ValueError as e:
            raise HTTPException(422, str(e))
        row = StudentAnswer(question_id=tq.id, answer=data.answer, is_correct=res.is_correct,
                            score=res.score, misconception=res.misconception)
    db.add(row)
    db.flush()
    add_next_question(db, student, test, db.get(Topic, test.topic_id))
    _touch(test)
    db.commit()
    return _state(db, test)


@router.post("/{test_id}/finish")
def finish(test_id: int, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    test = _owned_test(db, student, test_id)
    try:
        finish_test(db, student, test)
    except FinishedError:
        raise HTTPException(409, "Тест уже завершён")
    except NoAnswersError:
        raise HTTPException(422, "В тесте нет ни одного ответа")
    return _state(db, test)