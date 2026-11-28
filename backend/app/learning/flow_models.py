"""Состояние потока обучения по теме: на каком шаге ученик и какие тест и урок к нему привязаны.
Таблица создаётся автоматически (create_all), существующие данные не затрагиваются."""
from datetime import datetime

from sqlalchemy import Column, DateTime, Integer, String

from app.database.connection import Base


class LearningFlow(Base):
    __tablename__ = "learning_flows"
    id = Column(Integer, primary_key=True)
    student_id = Column(Integer, index=True, nullable=False)
    topic_id = Column(Integer, index=True, nullable=False)
    step = Column(String(20), nullable=False, default="diagnostic")
    status = Column(String(12), nullable=False, default="active")   # active | completed
    diagnostic_test_id = Column(Integer, nullable=True)
    lesson_id = Column(Integer, nullable=True)
    post_test_id = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)