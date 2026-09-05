# 👑 DBVizier — AI-Powered Standup & Engineering Intelligence Platform

<div align="center">

![Node.js](https://img.shields.io/badge/Node.js-v18%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Express.js](https://img.shields.io/badge/Express.js-Backend-000000?style=for-the-badge&logo=express&logoColor=white)
![SQLite3](https://img.shields.io/badge/SQLite3-Embedded%20DB-003B57?style=for-the-badge&logo=sqlite&logoColor=white)
![Telegram Bot](https://img.shields.io/badge/Telegram%20Bot-Telegraf-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/TailwindCSS-Aesthetics-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![AI Sentiment](https://img.shields.io/badge/AI%20Radar-Burnout%20Detection-D6A84B?style=for-the-badge&logo=sparkles&logoColor=white)

**An intelligent, asynchronous daily standup, sprint intelligence, and burnout radar system that connects engineering teams over Telegram with real-time analytics.**

[Key Features](#-key-features) • [Architecture](#-architecture) • [Quick Start](#-quick-start) • [Bot Commands](#-telegram-bot-commands) • [Tech Stack](#-tech-stack)

</div>

---

## 📖 Overview

**DBVizier** transforms daily standups from tedious meetings into a seamless, asynchronous, and AI-assisted workflow. It dispatches daily check-in questions directly to developers via Telegram, intelligently parses freeform or numbered responses into structured tasks and blockers, detects prolonged impediments with an **AI Burnout & Chronic Blocker Radar**, and provides engineering leads with a command center dashboard.

---

## ✨ Key Features

### 1. ☀️ Daily Standup Command Center
- **Live AI Morning Digest**: High-level summary of team attendance, completed deliverables, and active blockers.
- **Actionable Blocker Management**: Instantly resolve impediments with 1-click or send encrypted lead guidance directly to the developer's Telegram.
- **Interactive Standup Cards**: Displays yesterday’s accomplishments, today’s planned sprint tasks, and flagged blockers.

### 2. ⚡ AI Burnout & Chronic Blocker Radar
- **Multi-Day Blocker Detection**: Automatically identifies developers stuck on dependencies for **2+ consecutive check-ins**.
- **AI Sentiment & Stress Analysis**: Scans standup tone for stagnation or frustration keywords to compute a **Risk Score (0–100%)**.
- **Early Warning Banner**: Surfaces high-risk blockers with actionable 1-on-1 mentorship recommendations.

### 3. ⏰ Real-Time Dynamic Automation Scheduler
- **Zero-Restart Time Sync**: Edit standup prompt times, nudge reminders, or weekly recap times from the UI—the scheduler evaluates SQLite every 3 seconds and triggers at the exact minute.
- **Custom Question Builder**: Add, edit, or remove questions dynamically (e.g., accomplishments, planned tasks, PR links, Jira tickets).
- **"Run Now" Triggers**: Manually trigger any automation rule on-demand.

### 4. 📊 Multi-Period Work-Log Intelligence
- **Daily View**: Individual check-in details and real-time blocker status.
- **Weekly View**: 5-day recap, total tasks shipped, consistency rate, and velocity metrics.
- **Monthly View**: Monthly review, milestones achieved, and recurring bottleneck patterns.
- **Custom Date Range 📅**: Filter work logs across any sprint window with 1-click CSV/PDF export.

### 5. 🤖 Ask Vizier — Natural Language Query Assistant
- Ask plain English questions about your team:
  - *"Who is blocked right now and needs help?"*
  - *"What did Rahul work on this week?"*
  - *"Summarize Arjun's progress for Sprint 4"*

---

## 🏗️ Architecture

```mermaid
graph TD
    A["⏰ Dynamic Scheduler (server.js)"] -->|Polls Config| B[("SQLite Database (dbvizier.sqlite)")]
    A -->|Dispatches Prompts| C["🤖 Telegram Bot (bot.js)"]
    C -->|Delivers Questions| D["📱 Developers (Telegram Chat)"]
    D -->|Submits Standup Updates| C
    C -->|Sends Raw Text| E["🧠 AI & NLP Engine (ai.js)"]
    E -->|Structured Tasks & Sentiment| B
    B -->|Live REST API (/api/overview)| F["💻 DBVizier Dashboard (index.html)"]
    F -->|1-Click Senior Guidance| C
```

---

## 🚀 Quick Start

### 1. Clone the Repository
```bash
git clone https://github.com/your-username/db-vizier.git
cd db-vizier
```

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy [`.env.example`](file:///.env.example) to `.env`:
```bash
cp .env.example .env
```
Edit `.env` with your settings:
```env
PORT=3001
TELEGRAM_BOT_TOKEN=your_telegram_bot_token_from_botfather
GEMINI_API_KEY=your_optional_gemini_api_key
```
> **Note:** If no Telegram Bot token is provided, the dashboard functions in interactive simulation mode.

### 4. Start the Application
```bash
npm start
```
Open your browser and navigate to:
👉 **`http://localhost:3001`**

---

## 📱 Telegram Bot Commands

| Command | Description |
| :--- | :--- |
| `/start` | Welcomes the developer, registers their chat ID, and shows active standup questions. |
| `/standup` | Prompts the developer to submit today's standup check-in. |
| `/status` | Displays today's recorded accomplishments, planned tasks, and blocker status. |
| `/help` | Lists all available bot commands and instructions. |

---

## 🛠️ Tech Stack

- **Backend**: Node.js, Express.js, REST API
- **Telegram Bot Engine**: Telegraf.js
- **Database**: SQLite3 (Embedded, Zero-Latency, WAL mode)
- **AI & Sentiment Layer**: Heuristic NLP & Google Gemini API Integration
- **Frontend**: Vanilla HTML5, Vanilla JavaScript, TailwindCSS, Lucide Icons, Glassmorphism Aesthetics

---

## 🔒 Security & Privacy

- **Zero Secret Leakage**: Bot tokens and private API keys are kept strictly in `.env` (ignored by Git).
- **Local Data Storage**: All employee standup records, Telegram chat IDs, and analytics are stored locally in `dbvizier.sqlite` and excluded from source control.

---

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
