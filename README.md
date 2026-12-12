# BavaAtlas

**BavaAtlas** — персональная интеллектуальная поисковая и исследовательская система (AI BavaAgents, Generation I).

Проект строится по модульной архитектуре **«Единое ядро + специализированные модули»**:
* **Общее ядро:** безопасный сбор данных (HTTP + Playwright), локальное хранилище (SQLite FTS5 + неизменяемые оригиналы), извлечение структурированного текста (HTML/XML/PDF), верификация источников, интеграция с внешним AI-коннектором пользователя и нативный **MCP-сервер** для AI-агентов.
* **Специализированные модули:**
  * **Jobs.cz** — поиск вакансий в Чехии (унаследованный и сохраняемый рабочий модуль);
  * **Science & Medicine** — сбор и проверка научных публикаций (Europe PMC / PubMed / Crossref / OpenAlex);
  * **Hugging Face** — отбор и скачивание датасетов и карточек моделей для обучения;
  * **Universal URL / PDF** — точечный разбор произвольных ссылок и документов.

Подробные правила разработки зафиксированы в [AGENTS.md](AGENTS.md), а поэтапный план — в [docs/ARCHITECTURE_AND_ROADMAP.md](docs/ARCHITECTURE_AND_ROADMAP.md).

## Локальный запуск (Windows PowerShell)

```powershell
npm.cmd ci --include=dev
npm.cmd run dev
```

* Фронтенд: `http://localhost:5173`
* Бэкенд (health check): `http://localhost:4000/api/health`

## Проверки и тесты

```powershell
npm.cmd run check
npm.cmd test
```
