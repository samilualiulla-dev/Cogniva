"""«Продолжить обучение»: последние темы, с которыми работал ученик (по реальным тестам и урокам)."""
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.ai.lesson_models import LessonSession
from app.database.connection import get_db
from app.database.models import DiagnosticTest, Student, Subject, SubtopicProgress, Topic
from app.deps import current_student

router = APIRouter(prefix="/api/learning", tags=["learning"])


@router.get("/recent")
def recent(student: Student = Depends(current_student), db: Session = Depends(get_db)):
    events: dict[int, dict] = {}

    def note(topic_id: int, when, action: str, lesson_id=None):
        if when is None:
            return
        cur = events.get(topic_id)
        if cur is None or when > cur["when"]:
            events[topic_id] = {"when": when, "action": action, "lesson_id": lesson_id or (cur or {}).get("lesson_id")}
        elif lesson_id and not cur.get("lesson_id"):
            cur["lesson_id"] = lesson_id

    for t in db.query(DiagnosticTest).filter_by(student_id=student.id).filter(DiagnosticTest.status != "abandoned"):
        when = t.finished_at or t.started_at
        if t.status == "in_progress":
            action = "Диагностика не завершена"
        elif t.kind == "post_lesson":
            action = "Итоговый тест пройден"
        else:
            action = "Диагностика пройдена"
        note(t.topic_id, when, action)
    for l in db.query(LessonSession).filter_by(student_id=student.id):
        note(l.topic_id, l.created_at, "Урок начат", l.id)

    lessons_completed = (db.query(DiagnosticTest)
                         .filter_by(student_id=student.id, kind="post_lesson", status="finished").count())
    items = []
    for topic_id, ev in sorted(events.items(), key=lambda kv: kv[1]["when"], reverse=True)[:6]:
        topic = db.get(Topic, topic_id)
        if not topic:
            continue
        subj = db.get(Subject, topic.subject_id)
        if not subj or subj.student_id != student.id:
            continue
        ids = [st.id for st in topic.subtopics if st.key]
        progs = (db.query(SubtopicProgress)
                 .filter(SubtopicProgress.student_id == student.id, SubtopicProgress.subtopic_id.in_(ids),
                         SubtopicProgress.tasks_done > 0).all()) if ids else []
        mastery = round(sum(p.mastery for p in progs) / len(progs), 3) if progs else None
        items.append({"topic_id": topic.id, "topic_name": topic.name, "subject_id": subj.id,
                      "subject_name": subj.name, "last_activity": ev["when"].isoformat(),
                      "action": ev["action"], "lesson_id": ev["lesson_id"],
                      "mastery": mastery, "assessed": len(progs), "subtopics": len(ids)})
    return {"items": items, "lessons_completed": lessons_completed}
