"""Динамика школьных оценок: по предмету, по периодам, по типам работ и сравнение предметов.

Считается только по реально сохранённым оценкам. Если оценок мало, возвращаются пустые значения (None),
а не придуманные: интерфейс показывает «Недостаточно оценок».
Формула платформы везде одна: процент = сумма набранных баллов / сумма максимумов * 100
(так же считает фронтенд в gradeStats.ts), поэтому предметы с разной шкалой можно сравнивать."""
from datetime import date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.academics.subjects import owned_subject
from app.database.connection import get_db
from app.database.models import GradeRecord, Student, Subject
from app.deps import current_student

router = APIRouter(prefix="/api/grades", tags=["grade-dynamics"])

Period = Literal["7d", "30d", "term", "semester", "all"]
KINDS = ("sor", "soch", "control", "selfwork", "other")

# Учебный год считается с 1 сентября. Границы четвертей и полугодий приближённые (по месяцам);
# точные даты вашей школы можно поменять здесь.
QUARTERS = [("Q1", (9, 1), (10, 31)), ("Q2", (11, 1), (12, 31)),
            ("Q3", (1, 1), (3, 31)), ("Q4", (4, 1), (8, 31))]
SEMESTERS = [("S1", (9, 1), (12, 31)), ("S2", (1, 1), (8, 31))]


def _span(table, today: date, label_ru: str, suffix: str) -> tuple[date, date, str]:
    for i, (_, (m1, d1), (m2, d2)) in enumerate(table, 1):
        start, end = date(today.year, m1, d1), date(today.year, m2, d2)
        if start <= today <= end:
            return start, end, f"{i}-{suffix} {label_ru}"
    raise AssertionError("таблица периодов должна покрывать весь год")


def period_range(period: str, today: date | None = None) -> tuple[date | None, date | None, str]:
    """(с даты, по дату, подпись). None в границе = без ограничения."""
    today = today or date.today()
    if period == "7d":
        return today - timedelta(days=6), today, "Последние 7 дней"
    if period == "30d":
        return today - timedelta(days=29), today, "Последние 30 дней"
    if period == "term":
        a, b, label = _span(QUARTERS, today, "четверть", "я")
        return a, b, f"Текущая четверть ({label})"
    if period == "semester":
        a, b, label = _span(SEMESTERS, today, "полугодие", "е")
        return a, b, f"Текущее полугодие ({label})"
    return None, None, "Весь период"


def _point(g: GradeRecord) -> dict:
    return {"id": g.id, "date": g.date.isoformat(), "percent": round(g.score / g.max_score * 100, 1),
            "score": g.score, "max_score": g.max_score, "kind": g.kind, "title": g.title,
            "comment": g.comment or ""}


def _query(db: Session, student: Student, subject_id: int | None, period: str, kinds: list[str] | None):
    start, end, label = period_range(period)
    q = db.query(GradeRecord).filter_by(student_id=student.id)
    if subject_id is not None:
        q = q.filter_by(subject_id=subject_id)
    if start:
        q = q.filter(GradeRecord.date >= datetime.combine(start, time.min))
    if end:
        q = q.filter(GradeRecord.date <= datetime.combine(end, time.max))
    if kinds:
        q = q.filter(GradeRecord.kind.in_(kinds))
    return q.order_by(GradeRecord.date, GradeRecord.id).all(), start, end, label


def _avg(points: list[dict]) -> float | None:
    """Взвешенный процент: сумма баллов / сумма максимумов (как в gradeStats.ts)."""
    total_max = sum(p["max_score"] for p in points)
    return round(sum(p["score"] for p in points) / total_max * 100, 1) if total_max > 0 else None


def _clean_kinds(kinds: list[str] | None) -> list[str]:
    return [k for k in (kinds or []) if k in KINDS]


@router.get("/dynamics")
def dynamics(subject_id: int, period: Period = "all", kind: list[str] | None = Query(default=None),
             student: Student = Depends(current_student), db: Session = Depends(get_db)):
    """Динамика оценок одного предмета за период. kind можно повторять: ?kind=sor&kind=soch."""
    subject = owned_subject(db, student, subject_id)
    kinds = _clean_kinds(kind)
    rows, start, end, label = _query(db, student, subject.id, period, kinds)
    points = [_point(g) for g in rows]
    # состав работ показываем без фильтра по типу, чтобы ученик видел, какие типы вообще есть
    all_rows, *_ = _query(db, student, subject.id, period, None)
    by_kind = {}
    for g in all_rows:
        k = by_kind.setdefault(g.kind, {"kind": g.kind, "count": 0, "got": 0.0, "max": 0.0})
        k["count"] += 1
        k["got"] += g.score
        k["max"] += g.max_score
    return {
        "subject": {"id": subject.id, "name": subject.name},
        "period": period, "period_label": label,
        "from": start.isoformat() if start else None, "to": end.isoformat() if end else None,
        "kinds": kinds,
        "count": len(points),
        "average_percent": _avg(points),
        "last": points[-1] if points else None,
        "change": round(points[-1]["percent"] - points[0]["percent"], 1) if len(points) >= 2 else None,
        "enough_for_trend": len(points) >= 2,
        "points": points,
        "by_kind": [{"kind": k["kind"], "count": k["count"], "average_percent": round(k["got"] / k["max"] * 100, 1)}
                    for k in by_kind.values()],
    }


@router.get("/compare")
def compare(period: Period = "all", student: Student = Depends(current_student), db: Session = Depends(get_db)):
    """Динамика по всем предметам, у которых есть оценки за период, в единой шкале 0-100%."""
    out = []
    for s in db.query(Subject).filter_by(student_id=student.id).order_by(Subject.id):
        rows, _, _, label = _query(db, student, s.id, period, None)
        if not rows:
            continue
        points = [_point(g) for g in rows]
        out.append({"id": s.id, "name": s.name, "count": len(points), "average_percent": _avg(points),
                    "points": [{"date": p["date"], "percent": p["percent"]} for p in points]})
    _, _, _, label = _query(db, student, None, period, None)
    return {"period": period, "period_label": label, "subjects": out,
            "explanation": "Процент = сумма набранных баллов / сумма максимальных баллов * 100. "
                           "Поэтому предметы с разной шкалой оценивания (5, 10, 100 баллов) сравнимы."}
