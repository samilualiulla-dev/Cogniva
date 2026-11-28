"""API потока обучения по теме: диагностика -> результат -> урок -> закрепление -> итог.
Поток помнит, на каком шаге ученик, и не даёт перескочить через шаги."""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.academics.subjects import owned_topic
from app.ai.lesson_models import LessonSession
from app.database.connection import get_db
from app.database.models import DiagnosticTest, Student
from app.deps import current_student
from app.learning.flow_models import LearningFlow

router = APIRouter(prefix="/api/flow", tags=["flow"])

Step = Literal["diagnostic", "result", "lesson", "consolidation", "summary"]


class FlowOpen(BaseModel):
    topic_id: int


class FlowPatch(BaseModel):
    step: Optional[Step] = None
    diagnostic_test_id: Optional[int] = None
    lesson_id: Optional[int] = None
    post_test_id: Optional[int] = None
    finish: bool = False


def _public(f: LearningFlow) -> dict:
    return {"id": f.id, "topic_id": f.topic_id, "step": f.step, "status": f.status,
            "diagnostic_test_id": f.diagnostic_test_id, "lesson_id": f.lesson_id,
            "post_test_id": f.post_test_id}


def _owned_flow(db: Session, student: Student, flow_id: int) -> LearningFlow:
    f = db.get(LearningFlow, flow_id)
    if not f or f.student_id != student.id:
        raise HTTPException(404, "Поток обучения не найден")
    return f


def _test_for(db: Session, student: Student, flow: LearningFlow, test_id: int, kind: str) -> DiagnosticTest:
    t = db.get(DiagnosticTest, test_id)
    if not t or t.student_id != student.id or t.topic_id != flow.topic_id or t.kind != kind:
        raise HTTPException(422, "Этот тест не подходит для данного шага")
    return t


@router.post("")
def open_flow(data: FlowOpen, student: Student = Depends(current_student), db: Session = Depends(get_db)):
    topic = owned_topic(db, student, data.topic_id)
    f = (db.query(LearningFlow)
         .filter_by(student_id=student.id, topic_id=topic.id, status="active")
         .order_by(LearningFlow.id.desc()).first())
    if not f:
        f = LearningFlow(student_id=student.id, topic_id=topic.id, step="diagnostic", status="active")
        db.add(f)
        db.commit()
        db.refresh(f)
    return _public(f)


@router.patch("/{flow_id}")
def patch_flow(flow_id: int, data: FlowPatch, student: Student = Depends(current_student),
               db: Session = Depends(get_db)):
    f = _owned_flow(db, student, flow_id)
    if f.status != "active":
        raise HTTPException(409, "Поток уже завершён")

    # 1. привязки (проверяются до смены шага, чтобы их можно было передать вместе с шагом)
    if data.diagnostic_test_id is not None:
        f.diagnostic_test_id = _test_for(db, student, f, data.diagnostic_test_id, "diagnostic").id
    if data.post_test_id is not None:
        f.post_test_id = _test_for(db, student, f, data.post_test_id, "post_lesson").id
    if data.lesson_id is not None:
        lesson = db.get(LessonSession, data.lesson_id)
        if not lesson or lesson.student_id != student.id or lesson.topic_id != f.topic_id:
            raise HTTPException(422, "Урок не найден")
        f.lesson_id = lesson.id

    # 2. смена шага
    if data.step and data.step != f.step:
        _move(db, f, data.step)

    # 3. завершение потока
    if data.finish:
        if f.step not in ("result", "summary"):
            raise HTTPException(409, "Завершить поток можно только после результата диагностики")
        f.status = "completed"

    db.commit()
    db.refresh(f)
    return _public(f)


def _move(db: Session, f: LearningFlow, new: str) -> None:
    if new == "diagnostic":                       # «Пройти заново»
        if f.step != "result":
            raise HTTPException(409, "Повторить диагностику можно только с экрана результата")
        f.diagnostic_test_id = None
    elif new == "result":
        if f.step != "diagnostic":
            raise HTTPException(409, "Недопустимый переход")
        t = db.get(DiagnosticTest, f.diagnostic_test_id) if f.diagnostic_test_id else None
        if not t or t.status != "finished":
            raise HTTPException(409, "Диагностика ещё не завершена")
    elif new == "lesson":
        if f.step != "result" or not f.lesson_id:
            raise HTTPException(409, "Недопустимый переход")
    elif new == "consolidation":
        if f.step != "lesson":
            raise HTTPException(409, "Недопустимый переход")
    elif new == "summary":
        if f.step != "consolidation":
            raise HTTPException(409, "Недопустимый переход")
        t = db.get(DiagnosticTest, f.post_test_id) if f.post_test_id else None
        if not t or t.status != "finished":
            raise HTTPException(409, "Тест закрепления ещё не завершён")
    f.step = new
