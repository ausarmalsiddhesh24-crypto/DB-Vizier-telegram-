const sqlite3 = require('sqlite3').verbose();
const path = require('path');

const DB_PATH = path.join(__dirname, 'dbvizier.sqlite');
const db = new sqlite3.Database(DB_PATH);

function initDb() {
  db.serialize(() => {
    // 1. Employees table
    db.run(`
      CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        telegram_id TEXT UNIQUE,
        telegram_handle TEXT,
        role TEXT,
        department TEXT,
        initials TEXT,
        status TEXT DEFAULT 'active'
      )
    `);

    // 2. Daily Standup Logs table
    db.run(`
      CREATE TABLE IF NOT EXISTS standup_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        raw_message TEXT,
        yesterday_tasks TEXT,
        today_tasks TEXT,
        blockers TEXT,
        status TEXT DEFAULT 'on-track',
        risk_level TEXT DEFAULT 'low',
        submitted_at TEXT,
        FOREIGN KEY (employee_id) REFERENCES employees(id)
      )
    `);

    // 3. Weekly & Monthly Summaries table
    db.run(`
      CREATE TABLE IF NOT EXISTS summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL,
        period_type TEXT NOT NULL,
        period_key TEXT NOT NULL,
        ai_summary TEXT,
        tasks_completed INTEGER DEFAULT 0,
        tasks_in_progress INTEGER DEFAULT 0,
        blocker_count INTEGER DEFAULT 0,
        consistency_rate TEXT,
        generated_at TEXT,
        FOREIGN KEY (employee_id) REFERENCES employees(id)
      )
    `);

    // 4. Automations Configuration table
    db.run(`
      CREATE TABLE IF NOT EXISTS automations_config (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        trigger_time TEXT NOT NULL,
        days TEXT NOT NULL,
        questions TEXT NOT NULL,
        nudge_time TEXT,
        target_group TEXT,
        is_active INTEGER DEFAULT 1
      )
    `);

    // 5. Activity Logs table
    db.run(`
      CREATE TABLE IF NOT EXISTS activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        timestamp TEXT NOT NULL
      )
    `);

    // 6. Department-Specific Question Templates table
    db.run(`
      CREATE TABLE IF NOT EXISTS department_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        department TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        questions TEXT NOT NULL,
        updated_at TEXT
      )
    `, () => {
      seedDepartmentTemplates();
    });

    // Check if seeded
    db.get(`SELECT COUNT(*) as count FROM employees`, (err, row) => {
      if (err) return console.error("Database check failed:", err);
      if (row.count === 0) {
        seedDatabase();
      }
    });
  });
}

function seedDepartmentTemplates() {
  db.get(`SELECT COUNT(*) as count FROM department_templates`, (err, row) => {
    if (err || (row && row.count > 0)) return;

    console.log("Seeding default department-specific standup templates...");
    const templates = [
      {
        department: "Backend",
        title: "Backend & Core Architecture",
        description: "Focus on API endpoints, database migrations, microservices, and server infrastructure.",
        questions: JSON.stringify([
          "Which backend services, APIs, or database migrations did you build yesterday?",
          "What core backend endpoints, queries, or architecture tasks are you working on today?",
          "Any database locks, AWS permissions, or third-party service blockers?"
        ]),
        updated_at: new Date().toISOString()
      },
      {
        department: "Frontend",
        title: "Frontend & UI/UX Engineering",
        description: "Focus on Figma implementation, UI components, animations, and responsive browser testing.",
        questions: JSON.stringify([
          "What UI components, responsive pages, or styling did you implement yesterday?",
          "What client-side views, state management, or animations are you building today?",
          "Are you blocked by missing Figma specs, backend API contracts, or review feedback?"
        ]),
        updated_at: new Date().toISOString()
      },
      {
        department: "Fullstack",
        title: "Fullstack Product Delivery",
        description: "Focus on end-to-end features, payment flows, customer-facing integrations.",
        questions: JSON.stringify([
          "What end-to-end features or fullstack PRs did you close yesterday?",
          "What fullstack integrations, auth/payment flows, or views are you tackling today?",
          "Any third-party webhook, API schema, or staging environment blockers?"
        ]),
        updated_at: new Date().toISOString()
      },
      {
        department: "QA",
        title: "QA & Test Automation",
        description: "Focus on test case coverage, automated regressions, and release verification.",
        questions: JSON.stringify([
          "How many manual test cases or automated regression suites did you run yesterday?",
          "Which sprint user stories and test automation scripts are you verifying today?",
          "Any P0/P1 bugs, flaky tests, or staging environment downtime blocking you?"
        ]),
        updated_at: new Date().toISOString()
      },
      {
        department: "DevOps",
        title: "DevOps & Cloud Infrastructure",
        description: "Focus on CI/CD pipelines, container orchestration, monitoring, and cloud cost.",
        questions: JSON.stringify([
          "What CI/CD pipelines, Docker/Kubernetes configs, or cloud infrastructure did you ship yesterday?",
          "What server maintenance, cluster monitoring, or deployment tasks are planned today?",
          "Any cloud resource limits, IAM permissions, or production alert blockers?"
        ]),
        updated_at: new Date().toISOString()
      }
    ];

    const stmt = db.prepare(`INSERT OR IGNORE INTO department_templates (department, title, description, questions, updated_at) VALUES (?, ?, ?, ?, ?)`);
    templates.forEach(t => stmt.run(t.department, t.title, t.description, t.questions, t.updated_at));
    stmt.finalize();
  });
}

function seedDatabase() {
  console.log("Seeding DBVizier with engineering team initial data...");

  const employees = [
    { name: "Rahul Verma", telegram_id: null, telegram_handle: "@rahul_v", role: "Junior Backend Engineer", department: "Backend", initials: "RV", status: "blocked" },
    { name: "Arjun Mehta", telegram_id: null, telegram_handle: "@arjun_m", role: "Junior Fullstack Engineer", department: "Fullstack", initials: "AM", status: "on-track" },
    { name: "Sneha Sen", telegram_id: null, telegram_handle: "@sneha_ui", role: "Junior Frontend Developer", department: "Frontend", initials: "SS", status: "blocked" },
    { name: "Priya Nair", telegram_id: null, telegram_handle: "@priya_nair", role: "Junior QA Engineer", department: "QA", initials: "PN", status: "on-track" },
    { name: "Rohan Joshi", telegram_id: null, telegram_handle: "@rohan_j", role: "Junior Backend Engineer", department: "Backend", initials: "RJ", status: "pending" }
  ];

  const stmtEmp = db.prepare(`INSERT INTO employees (name, telegram_id, telegram_handle, role, department, initials, status) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  employees.forEach(e => stmtEmp.run(e.name, e.telegram_id, e.telegram_handle, e.role, e.department, e.initials, e.status));
  stmtEmp.finalize();

  const todayStr = "2026-09-04";
  const yesterdayStr = "2026-09-03";

  // Standup logs with multi-day history for AI Chronic Blocker & Burnout Analysis
  const logs = [
    {
      employee_id: 1, // Rahul (Yesterday - Blocked)
      date: yesterdayStr,
      raw_message: "Stuck on AWS IAM credentials. Still waiting for devops approval.",
      yesterday_tasks: JSON.stringify(["Researched AWS S3 presigned URLs", "Drafted S3 integration module"]),
      today_tasks: JSON.stringify(["Configure staging AWS S3 bucket", "Set up CORS policies"]),
      blockers: "Waiting on AWS IAM access key permissions from Lead",
      status: "blocked",
      risk_level: "high",
      submitted_at: "09:40 AM"
    },
    {
      employee_id: 1, // Rahul (Today - Consecutive Blocker #2)
      date: todayStr,
      raw_message: "Yesterday finished media compression middleware and 4 Jest tests. Today configuring AWS S3 bucket and reviewing PR 142. Blocked waiting on AWS IAM credentials. Feeling stuck on this infrastructure blocker.",
      yesterday_tasks: JSON.stringify(["Integrated image compression middleware", "Wrote 4 Jest unit tests for token refresh"]),
      today_tasks: JSON.stringify(["Configure AWS S3 storage bucket", "Review PR #142 for database schema"]),
      blockers: "Need AWS IAM S3 credentials from DevOps/Senior (Day 2)",
      status: "blocked",
      risk_level: "high",
      submitted_at: "09:34 AM"
    },
    {
      employee_id: 2, // Arjun
      date: todayStr,
      raw_message: "Yesterday completed Stripe webhook listener and migrated billing table. Today connecting webhooks to invoice generation service. No blockers.",
      yesterday_tasks: JSON.stringify(["Completed Stripe webhook listener for renewals", "Migrated billing table to support multi-currency"]),
      today_tasks: JSON.stringify(["Connect webhook events to invoice generation service", "Open PR and test edge cases"]),
      blockers: null,
      status: "on-track",
      risk_level: "low",
      submitted_at: "09:31 AM"
    },
    {
      employee_id: 3, // Sneha
      date: todayStr,
      raw_message: "Yesterday built responsive sidebar and fixed font bugs. Today starting 2FA modal design, but missing Figma error state mockups.",
      yesterday_tasks: JSON.stringify(["Built responsive sidebar & mobile drawer navigation", "Fixed font scaling glitches on tablet"]),
      today_tasks: JSON.stringify(["Implement 2FA modal design & OTP countdown timer"]),
      blockers: "Missing 2FA Figma error states (incorrect OTP & expired state)",
      status: "blocked",
      risk_level: "medium",
      submitted_at: "09:38 AM"
    },
    {
      employee_id: 4, // Priya
      date: todayStr,
      raw_message: "Yesterday ran regression suite for RC 1.4 and logged 3 Jira tickets. Today automating checkout flow with Playwright. No blockers.",
      yesterday_tasks: JSON.stringify(["Executed regression test suite for RC 1.4", "Logged 3 Jira bug tickets for Safari compatibility"]),
      today_tasks: JSON.stringify(["Automate checkout flow tests using Playwright", "Verify fix for bug #881"]),
      blockers: null,
      status: "on-track",
      risk_level: "low",
      submitted_at: "09:33 AM"
    }
  ];

  const stmtLogs = db.prepare(`INSERT INTO standup_logs (employee_id, date, raw_message, yesterday_tasks, today_tasks, blockers, status, risk_level, submitted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  logs.forEach(l => stmtLogs.run(l.employee_id, l.date, l.raw_message, l.yesterday_tasks, l.today_tasks, l.blockers, l.status, l.risk_level, l.submitted_at));
  stmtLogs.finalize();

  // Automations
  const automations = [
    {
      title: "Morning Standup Check-in",
      trigger_time: "09:30",
      days: "Mon-Fri",
      questions: JSON.stringify([
        "What did you accomplish yesterday?",
        "What are your core tasks for today?",
        "Are there any blockers or dependencies stopping you?"
      ]),
      nudge_time: "11:30",
      target_group: "All Junior Developers",
      is_active: 1
    },
    {
      title: "Gentle Follow-Up Nudge",
      trigger_time: "11:30",
      days: "Mon-Fri",
      questions: JSON.stringify(["Gentle reminder: Please complete your morning standup check-in!"]),
      nudge_time: null,
      target_group: "Unanswered Employees",
      is_active: 1
    },
    {
      title: "Friday Weekly Recap & AI Digest",
      trigger_time: "17:00",
      days: "Fri",
      questions: JSON.stringify(["What major sprint milestone did you ship this week?"]),
      nudge_time: null,
      target_group: "Engineering Team",
      is_active: 1
    }
  ];

  const stmtAuto = db.prepare(`INSERT INTO automations_config (title, trigger_time, days, questions, nudge_time, target_group, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  automations.forEach(a => stmtAuto.run(a.title, a.trigger_time, a.days, a.questions, a.nudge_time, a.target_group, a.is_active));
  stmtAuto.finalize();

  // Activity logs
  const activities = [
    { type: "blocker", title: "Blocker Flagged: Rahul Verma", description: "Classified as BLOCKED (Need AWS IAM S3 credentials).", timestamp: "09:34 AM" },
    { type: "submission", title: "Standup Processed: Priya Nair", description: "Parsed 2 accomplishments, 2 planned tasks. Saved to DB.", timestamp: "09:33 AM" },
    { type: "cron", title: "Cron Trigger: Morning Standup Prompt", description: "Dispatched 3 standard questions to 5 employees on Telegram.", timestamp: "09:30 AM" }
  ];

  const stmtAct = db.prepare(`INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`);
  activities.forEach(ac => stmtAct.run(ac.type, ac.title, ac.description, ac.timestamp));
  stmtAct.finalize();

  console.log("DBVizier database successfully initialized with demo seed data.");
}

module.exports = { db, initDb };
