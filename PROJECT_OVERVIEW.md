# DBVizier — System Architecture & Core Technical Overview

> **A comprehensive reference document designed for team leads, senior engineers, and stakeholders explaining the technical stack, architecture, modules, and operational workflows of DBVizier.**

---

## 1. Executive Summary

**DBVizier** is an automated asynchronous standup and employee intelligence system. It automates daily standups via an intelligent Telegram Bot (`@Reqort_automation_bot`), parses unstructured conversational updates using an AI/NLP engine into structured deliverables and blockers, and surfaces live team telemetry, burnout/blocker risks, and resolution workflows on a real-time command dashboard.

### Core Problem Solved
Traditional daily standups often disrupt developer flow state, consume 30–45 minutes of synchronized meeting time, and fail to track chronic blockers across multiple days. DBVizier enables **asynchronous, frictionless check-ins** where developers reply in natural language on Telegram, while leads gain real-time visibility into sprint progress, blockers, and cognitive stress levels.

---

## 2. Technology Stack Breakdown

| Architectural Layer | Technology / Library | Purpose & Rationale |
| :--- | :--- | :--- |
| **Backend Runtime** | **Node.js** (v18+) | Event-driven, asynchronous I/O runtime optimal for handling concurrent Telegram Webhooks and real-time cron polling loops. |
| **Web Server & REST APIs** | **Express.js** (v4.19.2) | Provides lightweight REST API endpoints for standup telemetry, employee profiles, department templates, and automations. |
| **Database Engine** | **SQLite3** (`sqlite3` v5.1.7) | Embedded relational database (`dbvizier.sqlite`). Zero-configuration, ACID-compliant, self-contained, and extremely fast with no cloud database overhead. |
| **Telegram Bot Engine** | **Telegraf.js** (v4.16.3) | Middleware-based Telegram Bot framework managing polling, command routing (`/start`, `/standup`, `/status`), and bidirectional messaging. |
| **Scheduling Engine** | **Dynamic Scheduler** (`server.js` + `node-cron`) | Real-time interval scheduler evaluating configured trigger times (`HH:MM`) and day-of-week criteria against database configurations with startup reboot deduplication. |
| **AI / NLP Intelligence** | **OpenAI / Google Gemini API** (`ai.js`) + **Local NLP Heuristics** | Pluggable hybrid engine: supports either OpenAI (`OPENAI_API_KEY`) or Google Gemini (`GEMINI_API_KEY`) for deep LLM task extraction, with an instant fallback local regex/token NLP parser if offline or unkeyed. |
| **Frontend UI Architecture** | **HTML5 + Vanilla JavaScript** | High-performance single-page application (SPA) with zero build overhead. Pure DOM manipulation ensuring sub-50ms render times. |
| **Styling & Design System** | **Vanilla CSS + Tailwind CSS (CDN)** | Bespoke **Dark Obsidian Design System** featuring curated HSL dark tones, glassmorphism, responsive 3-column cards grid, and custom telemetry animations. |
| **Icons & Typography** | **Lucide Icons** + **Inter & JetBrains Mono** | Modern SVG iconography and developer-focused typography. |

---

## 3. High-Level System Architecture

```
                                  +-----------------------------+
                                  |   Telegram App (Clients)    |
                                  |   Junior & Senior Devs      |
                                  +--------------+--------------+
                                                 |
                                     (Bidirectional HTTPS)
                                                 |
                                                 v
                                  +-----------------------------+
                                  |    Telegraf Bot Engine      |
                                  |          (bot.js)           |
                                  +--------------+--------------+
                                                 |
                                     (Unstructured text input)
                                                 |
                                                 v
                                  +-----------------------------+
                                  |       AI / NLP Module       |
                                  |           (ai.js)           |
                                  |  - Google Gemini API        |
                                  |  - Local Heuristic Parser   |
                                  |  - Sentiment & Burnout Risk |
                                  +--------------+--------------+
                                                 |
                                    (Structured JSON payloads)
                                                 |
                                                 v
+--------------------------+      +-----------------------------+      +--------------------------+
| Dynamic Cron Scheduler   | ---> |  Express REST Server & DB   | <--- | Real-Time Web Dashboard  |
| - Trigger Time (HH:MM)   |      |  (server.js & db.js)        |      | (index.html)             |
| - Day of Week Validation |      |  SQLite3 (dbvizier.sqlite)  |      | - 3-Card Responsive Grid |
| - Smart Nudge Filtering  |      +-----------------------------+      | - Dept Template Customizer|
+--------------------------+                                           | - One-Click Unblocking   |
                                                                       +--------------------------+
```

---

## 4. Key Modules & Source Code Organization

### `server.js` — Core Server & Automation Engine
- Initializes database schemas and boots the Telegraf bot.
- Hosts REST endpoints:
  - `GET /api/overview`: Computes team summary statistics, employee status, and burnout radar data.
  - `GET / POST /api/employees`: Employee roster management and profile editing.
  - `GET / POST /api/automations`: Scheduling configuration (trigger times, days of week, and custom questions).
  - `POST /api/automations/:id/trigger`: On-demand manual trigger from the web dashboard.
  - `GET / POST /api/department-templates`: Customized standup questions per department.
  - `POST /api/employees/:id/message`: Direct message relay from lead dashboard to employee on Telegram.
- **Dynamic Automation Scheduler**: Monitors configured trigger times every cycle, validates day of week (e.g. Mon–Fri, Friday only), and prevents duplicate triggers upon server restarts.

### `bot.js` — Telegram Bot & Dispatch System
- Connects to `@Reqort_automation_bot` via Telegram Bot API token.
- Handles user registration, capturing Telegram Chat IDs upon `/start`.
- Listens for `/standup`, `/status`, and direct conversation text.
- **`dispatchAutomationRule()`**: Universal dispatcher that:
  - Distributes department-specific templates to team members (Engineering, QA, Frontend, DevOps).
  - Implements **Smart Nudge Filtering**: Queries `standup_logs` for today's date and *strictly targets only unanswered employees*, gracefully skipping if all employees have already submitted.

### `ai.js` — AI Parsing & Burnout Sentiment Radar
- **`parseStandupMessage()`**: Converts raw conversational updates into:
  - `yesterday_tasks`: Array of completed deliverables.
  - `today_tasks`: Array of planned sprint tasks.
  - `blockers`: Explicit extracted blockers or `null`.
  - `status`: `on-track` vs `blocked`.
  - `risk_level`: `low`, `medium`, or `high`.
- **`analyzeBurnoutRisk()`**: Heuristic algorithm that evaluates consecutive blocked days, task rollover velocity, and language sentiment to assign a Cognitive Stress / Burnout Score (0–100%) and actionable diagnosis recommendations.

### `db.js` — Relational Database Layer
Manages the `dbvizier.sqlite` database across 6 core tables:
1. `employees`: User roster, roles, departments, initials, and Telegram IDs.
2. `standup_logs`: Daily standup entries with parsed JSON task arrays and timestamps.
3. `summaries`: Historical weekly and monthly AI sprint digests.
4. `automations_config`: Trigger rules, trigger times, days of week, target groups, and question sets.
5. `activity_logs`: Chronological audit log of cron triggers, submissions, and lead unblocking actions.
6. `department_templates`: Customized question sets mapped to distinct engineering departments.

### `index.html` — Command Center Frontend
- **Dark Obsidian UI**: Styled with sleek HSL tailored palettes and glassmorphism.
- **3-Card Responsive Grid**: Standup cards arranged 3 in a row on desktop/laptop displays.
- **Card Telemetry**:
  - Live status dot (Green = On Track, Red = Blocked, Amber = Pending).
  - Completed Yesterday & Planned Today task breakdowns.
  - High-visibility blocker alert boxes with **Resolve** and **Send Advice** actions.
  - Live Cognitive Stress / Flow State velocity meter.
- **Department Template Manager**: Lets leads customize specific standup questions for Backend, Frontend, Fullstack, QA, and DevOps teams.
- **Automations Manager**: Allows modifying trigger times (`HH:MM`) and trigger days (e.g. Friday, Monday, Mon–Fri) with instant persistence.

---

## 5. Key Differentiators & Talking Points for Seniors

1. **True Asynchronous Collaboration**: Eliminates synchronous standup fatigue. Developers answer when they transition tasks; leads review structured insights in seconds.
2. **Chronic Blocker Detection**: While basic bots only record text, DBVizier detects if a developer has been blocked for >48 hours and escalates it to **Critical / Chronic** status.
3. **No Automation Spam (Smart Nudging)**: Follow-up nudges only message employees with missing check-ins for the current day.
4. **Department Agility**: Engineering, QA, and DevOps workflows are fundamentally different; DBVizier supports tailored questions for each discipline rather than forcing generic prompts.
5. **Zero Cloud Infrastructure Cost**: Runs locally or on any modest VM with Node.js and SQLite—no mandatory Redis, PostgreSQL, or cloud Kubernetes dependencies required.
