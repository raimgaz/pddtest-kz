import sqlite3
import json
import re
import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "pdd_data", "pdd.db")
OUT_JSON = os.path.join(BASE_DIR, "pdd_data", "questions_prepared.json")

SECTION_NAMES = {
    1: "Общие положения",
    2: "Общие обязанности водителей",
    3: "Применение специальных сигналов",
    4: "Обязанности пешеходов и пассажиров",
    5: "Сигналы светофора и регулировщика",
    6: "Сигналы светофора и регулировщика",
    7: "Применение аварийной сигнализации и знака аварийной остановки",
    8: "Маневрирование",
    9: "Расположение транспортных средств на проезжей части",
    10: "Скорость движения",
    11: "Обгон, встречный разъезд",
    12: "Остановка и стоянка",
    13: "Проезд перекрестков",
    14: "Пешеходные переходы и остановки маршрутных ТС",
    15: "Движение через железнодорожные пути",
    16: "Движение по автомагистралям",
    17: "Движение в жилых зонах",
    18: "Приоритет маршрутных транспортных средств",
    19: "Пользование внешними световыми приборами и звуковыми сигналами",
    20: "Буксировка механических транспортных средств",
    21: "Учебная езда",
    22: "Перевозка пассажиров",
    23: "Перевозка грузов",
    24: "Дополнительные требования к движению велосипедов, мопедов и прогону животных"
}


def detect_category(txt, exp):
    m = re.search(r"(?:[Рр]аздел|[Гг]лава)\s*(\d+)", exp)
    if m and int(m.group(1)) in SECTION_NAMES:
        return SECTION_NAMES[int(m.group(1))]
    if "Дорожные знаки" in exp or "Приложение 1" in exp or "знак" in txt.lower():
        return "Дорожные знаки"
    if "Разметка" in exp or "Приложение 2" in exp or "разметк" in txt.lower():
        return "Дорожная разметка"
    if "Перечень неисправностей" in exp or "эксплуатац" in exp.lower() or "неисправн" in txt.lower():
        return "Допуск ТС к эксплуатации"
    if "Кодекс" in exp or "ответственност" in txt.lower() or "взыскан" in txt.lower():
        return "Административная ответственность"
    if any(w in (exp + " " + txt).lower() for w in ("медицинск", "помощ", "пострадавш", "кровотеч", "ожог", "перелом", "реанимац")):
        return "Первая медицинская помощь"
    return "Основы управления ТС и безопасность движения"


def main():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """
        SELECT id, text_ru, text_kz, text_en, answers_json, correct_answer_id,
               explanation_ru, question_video_url, explanation_video_url
        FROM questions
        ORDER BY id ASC
        """
    ).fetchall()
    conn.close()

    data = []
    for r in rows:
        exp = (r["explanation_ru"] or "").strip()
        txt = (r["text_ru"] or "").strip()
        data.append({
            "id": r["id"],
            "text_ru": r["text_ru"],
            "text_kz": r["text_kz"],
            "text_en": r["text_en"],
            "correct_answer_id": r["correct_answer_id"],
            "explanation_ru": r["explanation_ru"],
            "question_video_url": r["question_video_url"],
            "explanation_video_url": r["explanation_video_url"],
            "category": detect_category(txt, exp),
            "answers": json.loads(r["answers_json"]),
        })

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)

    print(f"Synced {len(data)} questions -> {OUT_JSON} ({os.path.getsize(OUT_JSON) / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
