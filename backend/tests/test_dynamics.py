"""Динамика оценок: отдельно по предметам, периоды, типы работ, пустые состояния, миграция старой базы."""
from datetime import date, timedelta

from sqlalchemy import create_engine, text

from app.academics.dynamics import period_range
from app.database import migrate as migrate_module


def ids(client, h):
    tree = client.get("/api/subjects", headers=h).json()
    by_name = {s["name"]: s for s in tree}
    physics, math = by_name["Физика"], by_name["Алгебра"]
    sub = physics["topics"][0]["subtopics"][0]["id"]
    return physics["id"], math["id"], sub


def grade(client, h, subject_id, score, max_score=10, days_ago=0, kind="other", **extra):
    d = (date.today() - timedelta(days=days_ago)).isoformat()
    r = client.post("/api/grades", headers=h, json={"subject_id": subject_id, "score": score,
                                                    "max_score": max_score, "date": d, "kind": kind, **extra})
    assert r.status_code == 201, r.text
    return r.json()


def dyn(client, h, subject_id, **params):
    return client.get("/api/grades/dynamics", params={"subject_id": subject_id, **params}, headers=h).json()


def test_empty_state_has_no_invented_values(client, auth):
    physics, _, _ = ids(client, auth)
    d = dyn(client, auth, physics)
    assert d["count"] == 0 and d["points"] == [] and d["average_percent"] is None
    assert d["last"] is None and d["change"] is None and d["enough_for_trend"] is False


def test_single_grade_is_one_point_not_a_line(client, auth):
    physics, _, _ = ids(client, auth)
    grade(client, auth, physics, 8)
    d = dyn(client, auth, physics)
    assert d["count"] == 1 and len(d["points"]) == 1 and d["average_percent"] == 80.0
    assert d["enough_for_trend"] is False and d["change"] is None


def test_subjects_are_separate(client, auth):
    physics, math, _ = ids(client, auth)
    grade(client, auth, physics, 10, days_ago=5)
    grade(client, auth, physics, 6, days_ago=1)
    grade(client, auth, math, 4, days_ago=2)
    p, m = dyn(client, auth, physics), dyn(client, auth, math)
    assert [x["percent"] for x in p["points"]] == [100.0, 60.0] and p["average_percent"] == 80.0
    assert p["last"]["percent"] == 60.0 and p["change"] == -40.0
    assert [x["percent"] for x in m["points"]] == [40.0] and m["subject"]["name"] == "Алгебра"


def test_periods_use_real_dates(client, auth):
    physics, _, _ = ids(client, auth)
    grade(client, auth, physics, 9, days_ago=3)
    grade(client, auth, physics, 5, days_ago=20)
    grade(client, auth, physics, 7, days_ago=200)
    assert dyn(client, auth, physics, period="7d")["count"] == 1
    assert dyn(client, auth, physics, period="30d")["count"] == 2
    assert dyn(client, auth, physics, period="all")["count"] == 3
    assert dyn(client, auth, physics, period="30d")["average_percent"] == 70.0


def test_term_and_semester_ranges():
    # ноябрь: 2-я четверть, 1-е полугодие
    a, b, label = period_range("term", date(2026, 11, 28))
    assert (a, b) == (date(2026, 11, 1), date(2026, 12, 31)) and "2-я четверть" in label
    a, b, label = period_range("semester", date(2026, 11, 28))
    assert (a, b) == (date(2026, 9, 1), date(2026, 12, 31)) and "1-е полугодие" in label
    assert period_range("semester", date(2027, 2, 10))[0] == date(2027, 1, 1)      # 2-е полугодие
    assert period_range("all")[0] is None and period_range("all")[1] is None


def test_kind_filter_and_breakdown(client, auth):
    physics, _, sub = ids(client, auth)
    grade(client, auth, physics, 9, kind="sor", subtopic_id=sub, days_ago=4)
    grade(client, auth, physics, 7, kind="soch", subtopic_id=sub, days_ago=3)
    grade(client, auth, physics, 5, kind="control", days_ago=2)
    grade(client, auth, physics, 8, kind="selfwork", days_ago=1)
    only = dyn(client, auth, physics, kind=["sor", "soch"])
    assert only["count"] == 2 and {p["kind"] for p in only["points"]} == {"sor", "soch"}
    kinds = {k["kind"]: k for k in only["by_kind"]}                 # состав без фильтра: видно все типы
    assert set(kinds) == {"sor", "soch", "control", "selfwork"} and kinds["control"]["average_percent"] == 50.0
    assert dyn(client, auth, physics, kind=["nonsense"])["count"] == 4   # неизвестный тип игнорируется


def test_validation_and_defaults(client, auth):
    physics, _, sub = ids(client, auth)
    bad = lambda **kw: client.post("/api/grades", headers=auth, json={"subject_id": physics, **kw}).status_code
    assert bad(score=11, max_score=10) == 422                                       # балл больше максимума
    assert bad(score=5, max_score=0) == 422
    assert bad(score=5, date=(date.today() + timedelta(days=30)).isoformat()) == 422   # дата в будущем
    assert bad(score=5, kind="sor") == 422                                          # СОР без подтемы
    g = grade(client, auth, physics, 5, kind="selfwork", comment="Тема: ускорение")
    assert g["comment"] == "Тема: ускорение" and g["source"] == "manual" and g["percent"] == 50.0
    today_default = client.post("/api/grades", headers=auth, json={"subject_id": physics, "score": 5}).json()
    assert today_default["date"].startswith(date.today().isoformat())              # без даты = сегодня


def test_edit_date_and_dynamics_follow(client, auth):
    physics, _, _ = ids(client, auth)
    g = grade(client, auth, physics, 8, days_ago=100)
    assert dyn(client, auth, physics, period="30d")["count"] == 0
    new_day = (date.today() - timedelta(days=2)).isoformat()
    assert client.patch(f"/api/grades/{g['id']}", headers=auth, json={"date": new_day}).status_code == 200
    assert dyn(client, auth, physics, period="30d")["count"] == 1
    assert client.delete(f"/api/grades/{g['id']}", headers=auth).status_code == 204
    assert dyn(client, auth, physics)["count"] == 0


def test_average_is_weighted_by_max_score(client, auth):
    physics, _, _ = ids(client, auth)
    grade(client, auth, physics, 5, max_score=5, days_ago=2)       # 100% по шкале 5
    grade(client, auth, physics, 50, max_score=100, days_ago=1)    # 50% по шкале 100
    # (5 + 50) / (5 + 100) = 52.4%, а не среднее процентов (75%)
    assert dyn(client, auth, physics)["average_percent"] == 52.4


def test_compare_uses_common_scale_and_skips_empty_subjects(client, auth):
    physics, math, _ = ids(client, auth)
    grade(client, auth, physics, 4, max_score=5, days_ago=2)        # 80%
    grade(client, auth, math, 50, max_score=100, days_ago=1)        # 50%
    c = client.get("/api/grades/compare", headers=auth).json()
    got = {s["name"]: s["average_percent"] for s in c["subjects"]}
    assert got == {"Физика": 80.0, "Алгебра": 50.0}              # остальные предметы без оценок не выводятся
    assert "Процент" in c["explanation"]


def test_students_do_not_see_other_dynamics(client, register):
    a, b = register("alice"), register("bob")
    physics, _, _ = ids(client, a)
    grade(client, a, physics, 9)
    assert client.get("/api/grades/dynamics", params={"subject_id": physics}, headers=b).status_code == 404
    c = client.get("/api/grades/compare", headers=b).json()
    assert c["subjects"] == []


def test_old_database_gets_new_columns_without_losing_data(tmp_path, monkeypatch):
    """Имитация вашей существующей cogniva.db: таблица оценок без новых колонок."""
    eng = create_engine(f"sqlite:///{(tmp_path / 'old.db').as_posix()}")
    with eng.begin() as c:
        c.execute(text("CREATE TABLE grade_records (id INTEGER PRIMARY KEY, student_id INT, subject_id INT, "
                       "subtopic_id INT, score FLOAT, max_score FLOAT, title VARCHAR(200), date DATETIME)"))
        c.execute(text("INSERT INTO grade_records (student_id, subject_id, score, max_score, title, date) "
                       "VALUES (1, 1, 8, 10, 'старая оценка', '2026-10-01 12:00:00')"))
    monkeypatch.setattr(migrate_module, "engine", eng)
    assert set(migrate_module.ensure_columns()) == {"kind", "comment", "source"}
    assert migrate_module.ensure_columns() == []                    # повторный запуск ничего не делает
    with eng.begin() as c:
        row = c.execute(text("SELECT title, score, kind, comment, source FROM grade_records")).one()
    assert tuple(row) == ("старая оценка", 8.0, "other", "", "manual")
