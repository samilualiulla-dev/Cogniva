"""Один раз: добавляет в существующую базу колонку kind (СОР/СОЧ).
Запуск из папки backend:  python -m app.database.migrate"""
from sqlalchemy import text

import app.database.models  # noqa: F401  (регистрирует таблицы)
from app.database.connection import Base, engine


# колонки, которые появились позже первой версии таблицы grade_records
GRADE_COLUMNS = {
    "kind": "VARCHAR(10) NOT NULL DEFAULT 'other'",
    "comment": "TEXT NOT NULL DEFAULT ''",
    "source": "VARCHAR(20) NOT NULL DEFAULT 'manual'",
}


def ensure_columns() -> list[str]:
    """Добавляет недостающие колонки в существующую базу. Данные не трогает. Возвращает список добавленных."""
    added = []
    with engine.begin() as conn:
        have = [row[1] for row in conn.execute(text("PRAGMA table_info(grade_records)"))]
        if not have:                       # таблицы ещё нет: её создаст create_all уже с нужными колонками
            return added
        for name, ddl in GRADE_COLUMNS.items():
            if name not in have:
                conn.execute(text(f"ALTER TABLE grade_records ADD COLUMN {name} {ddl}"))
                added.append(name)
    return added


def migrate() -> None:
    Base.metadata.create_all(engine)
    added = ensure_columns()
    print(f"Добавлены колонки: {', '.join(added)}." if added else "Все колонки уже есть, ничего делать не нужно.")


if __name__ == "__main__":
    migrate()