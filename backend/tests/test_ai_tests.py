"""Тесты, составленные ИИ: ИИ подменяем фейком, проверка ответов — кодом."""
import json

from app.ai import provider
from app.diagnostics import ai_questions


def _questions():
    qs = []
    for i in range(6):
        qs.append({"subtopic": "Закон Кулона", "type": "numeric", "difficulty": 1 + i % 3,
                   "text": f"Задача {i}: два заряда, найдите силу в ньютонах (вариант {i}).",
                   "options": [], "answer": 10 + i, "unit": "Н", "explanation": "F = kq1q2/r²"})
    for i in range(4):
        qs.append({"subtopic": "Электрическое поле", "type": "choice", "difficulty": 2,
                   "text": f"Вопрос {i}: куда направлена напряжённость поля положительного заряда?",
                   "options": ["От заряда", "К заряду", "По касательной", "Поля нет"], "answer": 0})
    qs.append({"subtopic": "Нет такой", "type": "choice", "text": "Плохой вопрос без подтемы из списка",
               "options": ["a", "b"], "answer": 0})                      # отсеется структурной проверкой
    return qs


class FakeAI(provider.AIProvider):
    name, model = "fake", "fake"

    def __init__(self, wrong=(1,)):
        self.wrong = set(wrong)       # номера вопросов (с 0), на которые «решатель» отвечает иначе

    def complete(self, system, messages, max_tokens=1500):
        if system == ai_questions.SOLVER:
            n = messages[0]["content"].count("\n") + 1
            qs = [q for q in _questions() if q["subtopic"] != "Нет такой"]
            ans = [(q["answer"] + 1 if i in self.wrong else q["answer"]) for i, q in enumerate(qs[:n])]
            return json.dumps({"answers": ans})
        return json.dumps({"subtopics": [{"name": "Закон Кулона", "description": "Сила взаимодействия зарядов"},
                                         {"name": "Электрическое поле", "description": "Напряжённость"}],
                           "questions": _questions()})


def _subject(client, auth, name="Физика"):
    return next(s for s in client.get("/api/subjects", headers=auth).json() if s["name"] == name)


def test_no_key_gives_clear_error(client, auth, monkeypatch):
    monkeypatch.setattr(provider, "get_provider", lambda: None)
    r = client.post("/api/ai-tests/generate", headers=auth,
                    json={"subject_id": _subject(client, auth)["id"], "topic_name": "Электростатика"})
    assert r.status_code == 503 and "GEMINI_API_KEY" in r.json()["detail"]


def test_generate_new_topic_and_pass_test(client, auth, monkeypatch):
    monkeypatch.setattr(provider, "get_provider", lambda: FakeAI(wrong=(1,)))
    sid = _subject(client, auth)["id"]
    r = client.post("/api/ai-tests/generate", headers=auth,
                    json={"subject_id": sid, "topic_name": "Электростатика", "count": 8})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["created"] == 8                      # 10 годных - 1 не прошёл проверку решением = 9 -> берём 8
    topic = next(t for t in _subject(client, auth)["topics"] if t["id"] == body["topic_id"])
    assert {s["name"] for s in topic["subtopics"]} == {"Закон Кулона", "Электрическое поле"}
    assert all(s["has_questions"] for s in topic["subtopics"])

    st = client.post("/api/tests", headers=auth, json={"topic_id": topic["id"]}).json()
    assert st["total"] == 8
    seen = 0
    while st["question"]:
        q = st["question"]
        assert "answer" not in q and "explanation" not in q          # ключ к ученику не уходит
        ans = "0" if q["qtype"] == "choice" else "999"
        st = client.post(f"/api/tests/{st['test_id']}/answers", headers=auth,
                         json={"question_id": q["id"], "answer": ans}).json()
        seen += 1
    assert seen == 8
    client.post(f"/api/tests/{st['test_id']}/finish", headers=auth)
    h = client.get(f"/api/tests/history?topic_id={topic['id']}", headers=auth).json()[0]
    names = {s["name"]: s for s in h["subtopics"]}
    assert names["Электрическое поле"]["correct"] == names["Электрическое поле"]["total"]   # «От заряда» верно
    assert names["Закон Кулона"]["correct"] == 0                                           # 999 неверно


def test_too_few_verified_questions(client, auth, monkeypatch):
    monkeypatch.setattr(provider, "get_provider", lambda: FakeAI(wrong=range(8)))
    r = client.post("/api/ai-tests/generate", headers=auth,
                    json={"subject_id": _subject(client, auth)["id"], "topic_name": "Оптика"})
    assert r.status_code == 502
    assert not any(t["name"] == "Оптика" for t in _subject(client, auth)["topics"])   # пустая тема не осталась


def test_other_student_cannot_use_topic(client, auth, monkeypatch):
    monkeypatch.setattr(provider, "get_provider", lambda: FakeAI())
    tid = _subject(client, auth)["topics"][0]["id"]
    r2 = client.post("/api/auth/register", json={"username": "other1", "password": "secret123",
                                                 "display_name": "O", "grade_level": 9})
    other = {"Authorization": "Bearer " + r2.json()["access_token"]}
    assert client.post("/api/ai-tests/generate", headers=other, json={"topic_id": tid}).status_code == 404
