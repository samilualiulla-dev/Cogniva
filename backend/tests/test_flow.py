from app.database.connection import SessionLocal
from app.database.models import TestQuestion
from app.diagnostics.evaluator import skip_suggested
from app.diagnostics.question_bank import get_question
from app.seed import seed_demo

GOOD_TEXT = ("Скорость показывает, как быстро меняется положение тела, "
             "а ускорение показывает, как быстро меняется скорость.")


def login_alex(client):
    with SessionLocal() as s:
        seed_demo(s)
    token = client.post("/api/auth/login", json={"username": "alex", "password": "demo12345"}).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def kinematics_id(client, h):
    return next(t["id"] for s in client.get("/api/subjects", headers=h).json()
                for t in s["topics"] if t["name"] == "Кинематика")


def bank_id(test_question_id):
    with SessionLocal() as s:
        return s.get(TestQuestion, test_question_id).bank_id


def answer(q, right):
    if right:
        return GOOD_TEXT if q.qtype == "text" else str(q.answer)
    if q.qtype == "text":
        return "не знаю как это объяснить"
    if q.qtype == "choice":
        wrong = [i for i in range(len(q.options)) if i != q.answer]
        return str(next((i for i in wrong if i in q.misconceptions), wrong[0]))
    return str(q.wrong_numbers[0][0] if q.wrong_numbers else q.answer + 100)


def play(client, h, topic, kind="diagnostic", right=True):
    """Проходит тест до конца и завершает его. Возвращает (id теста, result)."""
    state = client.post("/api/tests", json={"topic_id": topic, "kind": kind}, headers=h).json()
    test_id = state["test_id"]
    while state["question"]:
        q = get_question(bank_id(state["question"]["id"]))
        state = client.post(f"/api/tests/{test_id}/answers", headers=h,
                            json={"question_id": state["question"]["id"], "answer": answer(q, right)}).json()
    return test_id, client.post(f"/api/tests/{test_id}/finish", headers=h).json()["result"]


def open_flow(client, h, topic):
    return client.post("/api/flow", json={"topic_id": topic}, headers=h).json()


def patch(client, h, flow_id, **body):
    return client.patch(f"/api/flow/{flow_id}", json=body, headers=h)


def test_skip_suggested_rule():
    assert skip_suggested(0.9, [], False) is True
    assert skip_suggested(0.9, ["acceleration"], False) is False
    assert skip_suggested(0.7, [], False) is False
    assert skip_suggested(1.0, [], True) is False            # тест прерван досрочно


def test_full_path_and_new_cycle(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    f = open_flow(client, h, topic)
    assert f["step"] == "diagnostic" and f["status"] == "active"
    assert open_flow(client, h, topic)["id"] == f["id"]      # повторное открытие не плодит потоки

    d_id, res = play(client, h, topic)
    assert isinstance(res["skip_suggested"], bool)
    assert patch(client, h, f["id"], diagnostic_test_id=d_id).json()["diagnostic_test_id"] == d_id
    assert patch(client, h, f["id"], step="result").json()["step"] == "result"

    lesson = client.post("/api/lessons", json={"topic_id": topic}, headers=h).json()
    f2 = patch(client, h, f["id"], step="lesson", lesson_id=lesson["id"]).json()
    assert f2["step"] == "lesson" and f2["lesson_id"] == lesson["id"]
    assert patch(client, h, f["id"], step="consolidation").json()["step"] == "consolidation"
    assert patch(client, h, f["id"], post_test_id=d_id).status_code == 422   # диагностика — не закрепление

    p_id, _ = play(client, h, topic, "post_lesson")
    assert patch(client, h, f["id"], post_test_id=p_id).status_code == 200
    assert patch(client, h, f["id"], step="summary").json()["step"] == "summary"
    assert patch(client, h, f["id"], finish=True).json()["status"] == "completed"
    assert patch(client, h, f["id"], step="diagnostic").status_code == 409   # завершённый поток не трогаем

    nxt = open_flow(client, h, topic)
    assert nxt["id"] != f["id"] and nxt["step"] == "diagnostic"


def test_retake_and_skip_lesson(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    fid = open_flow(client, h, topic)["id"]
    d_id, _ = play(client, h, topic)
    patch(client, h, fid, diagnostic_test_id=d_id)
    patch(client, h, fid, step="result")
    back = patch(client, h, fid, step="diagnostic").json()   # «Пройти заново»
    assert back["step"] == "diagnostic" and back["diagnostic_test_id"] is None

    d2, _ = play(client, h, topic)
    patch(client, h, fid, diagnostic_test_id=d2)
    patch(client, h, fid, step="result")
    assert patch(client, h, fid, finish=True).json()["status"] == "completed"   # «Пропустить урок»


def test_flow_rejects_bad_moves(client, register):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    fid = open_flow(client, h, topic)["id"]
    assert patch(client, h, fid, step="lesson").status_code == 409     # перескочить шаг нельзя
    assert patch(client, h, fid, step="result").status_code == 409     # диагностики ещё нет
    assert patch(client, h, fid, finish=True).status_code == 409       # на шаге diagnostic не завершить
    started = client.post("/api/tests", json={"topic_id": topic}, headers=h).json()
    assert patch(client, h, fid, diagnostic_test_id=started["test_id"]).status_code == 200
    assert patch(client, h, fid, step="result").status_code == 409     # тест не завершён
    assert patch(client, h, fid, diagnostic_test_id=99999).status_code == 422

    other = register("mallory")
    assert patch(client, other, fid, step="result").status_code == 404
    assert client.post("/api/flow", json={"topic_id": topic}, headers=other).status_code == 404