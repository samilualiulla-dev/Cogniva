"""Попытки диагностики: автосохранение, продолжение, перезапуск, история, защита от устаревших вкладок."""
from app.database.connection import SessionLocal
from app.database.models import DiagnosticTest, StudentAnswer, SubtopicProgress
from app.diagnostics.question_bank import get_question
from test_flow import answer, bank_id, kinematics_id, login_alex, play


def start(client, h, topic, **extra):
    return client.post("/api/tests", json={"topic_id": topic, **extra}, headers=h)


def reply(client, h, state, right=True, **extra):
    q = get_question(bank_id(state["question"]["id"]))
    return client.post(f"/api/tests/{state['test_id']}/answers", headers=h,
                       json={"question_id": state["question"]["id"], "answer": answer(q, right), **extra})


def active(client, h, topic):
    return client.get("/api/tests/active", params={"topic_id": topic}, headers=h).json()["active"]


def test_no_active_attempt_at_first(client):
    h = login_alex(client)
    assert active(client, h, kinematics_id(client, h)) is None


def test_progress_survives_reload_and_resume(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    state = start(client, h, topic).json()
    total = state["total"]
    for _ in range(3):
        state = reply(client, h, state).json()
    assert state["answered"] == 3

    # «обновили страницу»: состояние берём заново с сервера
    again = active(client, h, topic)
    assert again["test_id"] == state["test_id"] and again["answered"] == 3
    assert again["total"] == total and again["status"] == "in_progress"
    assert again["question"]["id"] == state["question"]["id"]      # тот же следующий вопрос
    assert again["last_activity"] >= again["started_at"]


def test_cannot_start_second_attempt_automatically(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    first = start(client, h, topic).json()
    r = start(client, h, topic)
    assert r.status_code == 409
    detail = r.json()["detail"]
    assert detail["code"] == "unfinished_exists" and detail["attempt"]["test_id"] == first["test_id"]
    with SessionLocal() as s:
        assert s.query(DiagnosticTest).filter_by(status="in_progress").count() == 1


def test_restart_cancels_old_and_keeps_answers_separate(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    old = start(client, h, topic).json()
    old = reply(client, h, old).json()
    old = reply(client, h, old).json()

    new = start(client, h, topic, restart=True)
    assert new.status_code == 201
    new = new.json()
    assert new["test_id"] != old["test_id"] and new["answered"] == 0

    with SessionLocal() as s:
        assert s.get(DiagnosticTest, old["test_id"]).status == "abandoned"
        assert s.query(StudentAnswer).count() == 2                  # ответы старой попытки не удалены

    # в старую попытку писать больше нельзя
    assert reply(client, h, old).status_code == 409
    assert active(client, h, topic)["test_id"] == new["test_id"]


def test_abandoned_attempt_does_not_touch_profile_or_history(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    with SessionLocal() as s:
        before = {p.subtopic_id: (p.mastery, p.tasks_done) for p in s.query(SubtopicProgress)}
    old = start(client, h, topic).json()
    reply(client, h, old, right=False)
    start(client, h, topic, restart=True)
    with SessionLocal() as s:
        assert {p.subtopic_id: (p.mastery, p.tasks_done) for p in s.query(SubtopicProgress)} == before
    assert client.get("/api/tests/history", headers=h).json() == []


def test_finished_history_and_new_attempt_after_finish(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    first_id, res = play(client, h, topic)
    assert active(client, h, topic) is None                         # завершённая попытка не «незавершённая»
    second_id, _ = play(client, h, topic, right=False)              # новая попытка без вопросов о продолжении
    hist = client.get("/api/tests/history", params={"topic_id": topic}, headers=h).json()
    assert [x["test_id"] for x in hist] == [second_id, first_id]    # новые сверху
    assert hist[1]["score"] == res["score"] and hist[1]["finished_at"]


def test_stale_tab_cannot_overwrite(client):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    state = start(client, h, topic).json()
    stale = dict(state)                                             # вторая вкладка видит тот же вопрос
    assert reply(client, h, state, expected_number=1).status_code == 200
    r = reply(client, h, stale, expected_number=1)                  # устаревшая вкладка отвечает повторно
    assert r.status_code == 409
    with SessionLocal() as s:
        assert s.query(StudentAnswer).count() == 1                  # повторной записи нет


def test_attempts_are_private(client, register):
    h = login_alex(client)
    topic = kinematics_id(client, h)
    start(client, h, topic)
    other = register("mallory")
    assert client.get("/api/tests/active", params={"topic_id": topic}, headers=other).status_code == 404
    assert client.get("/api/tests/history", headers=other).json() == []


def test_unfinished_list(client, auth):
    assert client.get("/api/tests/unfinished", headers=auth).json() == []
    tid = client.get("/api/subjects", headers=auth).json()[0]["topics"][0]["id"]
    client.post("/api/tests", json={"topic_id": tid}, headers=auth)
    lst = client.get("/api/tests/unfinished", headers=auth).json()
    assert len(lst) == 1 and lst[0]["topic_id"] == tid and lst[0]["answered"] == 0 and lst[0]["topic_name"]


def test_history_and_recent(client, auth):
    tid = client.get("/api/subjects", headers=auth).json()[0]["topics"][0]["id"]
    st = client.post("/api/tests", json={"topic_id": tid}, headers=auth).json()
    q = st["question"]
    st2 = client.post(f"/api/tests/{st['test_id']}/answers", headers=auth,
                      json={"question_id": q["id"], "answer": "0" if q["qtype"] == "choice" else "1"}).json()
    assert len(st2["answers"]) == 1 and st2["answers"][0]["number"] == 1
    client.post(f"/api/tests/{st['test_id']}/finish", headers=auth)
    h = client.get(f"/api/tests/history?topic_id={tid}&kind=diagnostic", headers=auth).json()
    assert len(h) == 1 and h[0]["correct"] + h[0]["incorrect"] == 1 and h[0]["subject_name"] and h[0]["subtopics"]
    r = client.get("/api/learning/recent", headers=auth).json()
    assert r["items"][0]["topic_id"] == tid and r["items"][0]["action"] == "Диагностика пройдена"
    assert r["lessons_completed"] == 0


def test_chat_with_topic(client, auth):
    tid = client.get("/api/subjects", headers=auth).json()[0]["topics"][0]["id"]
    cid = client.post("/api/chat/conversations", headers=auth).json()["id"]
    r = client.post(f"/api/chat/conversations/{cid}/messages", headers=auth, json={"text": "не понял", "topic_id": tid})
    assert r.status_code == 200
    assert client.post(f"/api/chat/conversations/{cid}/messages", headers=auth,
                       json={"text": "x", "topic_id": 99999}).status_code == 404
