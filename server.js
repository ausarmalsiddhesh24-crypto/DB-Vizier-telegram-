require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { db, initDb } = require('./db');
const { initBot, promptAllEmployees, nudgePendingEmployees, notifyEmployee, dispatchAutomationRule } = require('./bot');
const { analyzeBurnoutRisk } = require('./ai');

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname)));

// Initialize DB and Bot
initDb();
initBot();

// ==========================================
// REAL-TIME DYNAMIC AUTOMATION SCHEDULER
// ==========================================
// Checks SQLite automations_config every 3 seconds against current local system time (HH:MM)
const firedTracker = {};
const serverStartTime = Date.now();

// Helper: Check if configured days (e.g. "Mon-Fri", "Fri", "Mon", "All") match today
function isMatchingDay(configuredDays, dateObj = new Date()) {
  if (!configuredDays || configuredDays.trim() === '' || configuredDays.toLowerCase() === 'all' || configuredDays.toLowerCase() === 'daily' || configuredDays.toLowerCase() === 'everyday') {
    return true;
  }
  const dayIndex = dateObj.getDay(); // 0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat
  const dayNames = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const fullDayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const currentShort = dayNames[dayIndex];
  const currentFull = fullDayNames[dayIndex];

  const conf = configuredDays.toLowerCase().trim();

  // "Mon-Fri" or "Mon - Fri" or "Weekdays"
  if (conf === 'mon-fri' || conf === 'mon - fri' || conf === 'weekdays') {
    return dayIndex >= 1 && dayIndex <= 5;
  }
  if (conf === 'weekends') {
    return dayIndex === 0 || dayIndex === 6;
  }

  // Comma or space separated: e.g. "Fri", "Friday", "Mon, Wed"
  const tokens = conf.split(/[\s,]+/).map(t => t.trim().toLowerCase());
  for (const token of tokens) {
    if (token === currentShort || token === currentFull) {
      return true;
    }
  }
  return false;
}

function startAutomationScheduler() {
  console.log("⏰ Real-Time Dynamic Automation Engine initialized. Actively monitoring configured trigger times...");
  
  // Seed current minute at boot so a restart during the trigger minute does not cause duplicate pings
  const bootDate = new Date();
  const bootHours = String(bootDate.getHours()).padStart(2, '0');
  const bootMins = String(bootDate.getMinutes()).padStart(2, '0');
  const bootMinuteStr = `${bootHours}:${bootMins}`;
  const bootDateStr = bootDate.toLocaleDateString('en-CA');

  db.all(`SELECT id, trigger_time FROM automations_config`, (err, rows) => {
    if (!err && rows) {
      rows.forEach(r => {
        let t = (r.trigger_time || '').trim();
        if (t.length === 4 && t[1] === ':') t = '0' + t;
        if (t === bootMinuteStr) {
          // Mark already handled for this minute on restart
          firedTracker[`${r.id}_${bootDateStr}_${bootMinuteStr}`] = true;
        }
      });
    }
  });

  setInterval(() => {
    // 5-second startup grace window to allow system to settle
    if (Date.now() - serverStartTime < 5000) return;

    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const currentTimeStr = `${hours}:${minutes}`; // e.g. "16:48"
    const todayDateStr = now.toLocaleDateString('en-CA'); // e.g. "2026-09-07"

    db.all(`SELECT * FROM automations_config WHERE is_active = 1`, async (err, automations) => {
      if (err || !automations) return;

      for (const auto of automations) {
        if (!auto.trigger_time) continue;

        // 1. Day of the week check (e.g. Fri Weekly Recap must ONLY trigger on Fridays)
        if (!isMatchingDay(auto.days, now)) {
          continue; // Today is not the scheduled day of the week!
        }

        let targetTime = auto.trigger_time.trim(); // e.g. "16:48" or "9:30"
        
        // Normalize single digit hours like "9:30" -> "09:30"
        if (targetTime.length === 4 && targetTime[1] === ':') {
          targetTime = '0' + targetTime;
        }

        if (targetTime === currentTimeStr) {
          const fireKey = `${auto.id}_${todayDateStr}_${currentTimeStr}`;
          if (!firedTracker[fireKey]) {
            firedTracker[fireKey] = true;

            // Check if already fired in activity_logs to prevent duplicate runs across restarts
            db.get(
              `SELECT id FROM activity_logs WHERE type = 'cron' AND title = ? AND description LIKE ? LIMIT 1`,
              [`Automated Trigger: ${auto.title}`, `%at ${currentTimeStr}%`],
              async (logErr, existingLog) => {
                if (existingLog) {
                  console.log(`ℹ️ [Scheduler] Automation #${auto.id} ("${auto.title}") already executed at ${currentTimeStr} today. Skipping.`);
                  return;
                }

                console.log(`⏰ [AUTO-TRIGGER] Firing Automation #${auto.id} ("${auto.title}") at scheduled time ${currentTimeStr} (Day: ${auto.days || 'All'})!`);

                const res = await dispatchAutomationRule(auto.id);
                const timeNow = `${hours}:${minutes}`;
                const autoDesc = res.message || `Executed rule at ${currentTimeStr}. Dispatched to ${res.count} connected employee(s).`;
                db.run(
                  `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
                  ['cron', `Automated Trigger: ${auto.title}`, autoDesc, timeNow]
                );
              }
            );
          }
        }
      }
    });
  }, 3000); // Check every 3 seconds for instant response
}

startAutomationScheduler();

// REST API Endpoints

// 1. Overview data with AI Burnout & Blocker Radar Analysis
app.get('/api/overview', (req, res) => {
  db.all(`
    SELECT e.id, e.name, e.telegram_handle, e.role, e.department, e.initials, e.status as emp_status,
           s.yesterday_tasks, s.today_tasks, s.blockers, s.status as standup_status, s.risk_level, s.submitted_at, s.date, s.raw_message
    FROM employees e
    LEFT JOIN (
      SELECT sl.* FROM standup_logs sl
      INNER JOIN (
        SELECT employee_id, MAX(id) as max_id FROM standup_logs GROUP BY employee_id
      ) latest ON sl.id = latest.max_id
    ) s ON e.id = s.employee_id
    ORDER BY e.id ASC
  `, [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });

    const total = rows.length;
    const submitted = rows.filter(r => r.standup_status != null).length;
    const blockers = rows.filter(r => r.standup_status === 'blocked').length;

    // Fetch recent standup logs for burnout analysis
    db.all(`SELECT employee_id, status, blockers, raw_message, date FROM standup_logs ORDER BY id DESC LIMIT 50`, [], (lErr, allLogs) => {
      const logsByEmp = {};
      (allLogs || []).forEach(l => {
        if (!logsByEmp[l.employee_id]) logsByEmp[l.employee_id] = [];
        logsByEmp[l.employee_id].push(l);
      });

      const employeesWithRadar = rows.map(r => {
        const empLogs = logsByEmp[r.id] || [{ status: r.standup_status, blockers: r.blockers, raw_message: r.raw_message }];
        const burnout = analyzeBurnoutRisk(empLogs, r.name);

        return {
          id: r.id,
          name: r.name,
          handle: r.telegram_handle,
          role: r.role,
          department: r.department || 'Engineering',
          initials: r.initials,
          status: r.standup_status || 'pending',
          submittedAt: r.submitted_at || 'Pending',
          yesterday: r.yesterday_tasks ? JSON.parse(r.yesterday_tasks) : [],
          today: r.today_tasks ? JSON.parse(r.today_tasks) : [],
          blockers: r.blockers,
          burnout: burnout
        };
      });

      const highRiskCount = employeesWithRadar.filter(e => e.burnout.riskLevel === 'high').length;
      const attentionCount = employeesWithRadar.filter(e => e.burnout.riskLevel === 'high' || e.burnout.riskLevel === 'medium').length;

      res.json({
        date: rows[0]?.date || new Date().toISOString().slice(0, 10),
        metrics: {
          totalEmployees: total,
          submittedCount: submitted,
          pendingCount: total - submitted,
          blockersCount: blockers,
          healthIndex: Math.round((submitted / (total || 1)) * 100),
          highRiskCount,
          attentionCount
        },
        employees: employeesWithRadar
      });
    });
  });
});

// 2. All employees
app.get('/api/employees', (req, res) => {
  db.all(`SELECT * FROM employees`, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// 3. Employee specific logs (Daily, Weekly, Monthly, Custom)
app.get('/api/employees/:id/logs', (req, res) => {
  const empId = req.params.id;
  const { period, start, end } = req.query;

  let query = `SELECT * FROM standup_logs WHERE employee_id = ? ORDER BY date DESC`;
  let params = [empId];

  if (period === 'daily') {
    query += ` LIMIT 1`;
  } else if (period === 'weekly') {
    query += ` LIMIT 5`;
  } else if (period === 'monthly') {
    query += ` LIMIT 25`;
  } else if (period === 'custom' && start && end) {
    query = `SELECT * FROM standup_logs WHERE employee_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC`;
    params = [empId, start, end];
  }

  db.all(query, params, (err, logs) => {
    if (err) return res.status(500).json({ error: err.message });

    db.get(`SELECT * FROM employees WHERE id = ?`, [empId], (eErr, emp) => {
      if (eErr || !emp) return res.status(404).json({ error: "Employee not found" });

      res.json({
        employee: emp,
        period: period || 'all',
        logs: logs.map(l => ({
          ...l,
          yesterday_tasks: JSON.parse(l.yesterday_tasks || '[]'),
          today_tasks: JSON.parse(l.today_tasks || '[]')
        }))
      });
    });
  });
});

// Create / Register new employee manually
app.post('/api/employees', (req, res) => {
  const { name, telegram_handle, role, department } = req.body;
  if (!name || !telegram_handle) {
    return res.status(400).json({ error: "Name and Telegram handle are required." });
  }

  const cleanHandle = telegram_handle.startsWith('@') ? telegram_handle : '@' + telegram_handle;
  const initials = name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() || 'EM';
  const dept = department || 'Engineering';

  db.run(
    `INSERT INTO employees (name, telegram_handle, role, department, initials, status) VALUES (?, ?, ?, ?, ?, 'pending')`,
    [name, cleanHandle, role || 'Junior Developer', dept, initials],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      console.log(`👤 New employee registered: ${name} (${cleanHandle}, ${dept})`);
      res.json({
        success: true,
        employee: {
          id: this.lastID,
          name,
          telegram_handle: cleanHandle,
          role: role || 'Junior Developer',
          department: dept,
          initials,
          status: 'pending'
        }
      });
    }
  );
});

// Edit / Update existing employee details (Name, Role, Department, Handle)
app.put('/api/employees/:id', (req, res) => {
  const empId = req.params.id;
  const { name, telegram_handle, role, department } = req.body;

  db.get(`SELECT * FROM employees WHERE id = ?`, [empId], (err, emp) => {
    if (err || !emp) return res.status(404).json({ error: "Employee not found." });

    const newName = name ? name.trim() : emp.name;
    const cleanHandle = telegram_handle ? (telegram_handle.startsWith('@') ? telegram_handle.trim() : '@' + telegram_handle.trim()) : emp.telegram_handle;
    const newRole = role ? role.trim() : emp.role;
    const newDept = department ? department.trim() : (emp.department || 'Engineering');
    const newInitials = newName.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase() || emp.initials;

    db.run(
      `UPDATE employees SET name = ?, telegram_handle = ?, role = ?, department = ?, initials = ? WHERE id = ?`,
      [newName, cleanHandle, newRole, newDept, newInitials, empId],
      function (updateErr) {
        if (updateErr) return res.status(500).json({ error: updateErr.message });

        const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        db.run(
          `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
          ['edit', `Profile Updated: ${newName}`, `Role set to "${newRole}", Department to "${newDept}".`, timeNow]
        );

        console.log(`👤 Employee #${empId} updated: ${newName} (${newRole} · ${newDept})`);
        res.json({
          success: true,
          employee: {
            id: Number(empId),
            name: newName,
            telegram_handle: cleanHandle,
            role: newRole,
            department: newDept,
            initials: newInitials,
            status: emp.status
          }
        });
      }
    );
  });
});

// Remove / Offboard employee
app.delete('/api/employees/:id', (req, res) => {
  const empId = req.params.id;

  db.get(`SELECT * FROM employees WHERE id = ?`, [empId], (err, emp) => {
    if (err || !emp) return res.status(404).json({ error: "Employee not found" });

    // Delete employee from employees table
    db.run(`DELETE FROM employees WHERE id = ?`, [empId], function (delErr) {
      if (delErr) return res.status(500).json({ error: delErr.message });

      // Clean up standup logs for this employee
      db.run(`DELETE FROM standup_logs WHERE employee_id = ?`, [empId]);

      // Log offboarding event
      const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      db.run(
        `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
        ['offboarding', `Employee Removed: ${emp.name}`, `${emp.name} (${emp.telegram_handle}) was offboarded from company roster.`, timeNow]
      );

      console.log(`🗑️ Employee #${empId} (${emp.name}) removed from database.`);
      res.json({ success: true, message: `${emp.name} has been removed from the roster.` });
    });
  });
});

// Resolve employee blocker
app.post('/api/employees/:id/resolve-blocker', (req, res) => {
  const empId = req.params.id;
  const { note } = req.body || {};

  db.get(`SELECT * FROM employees WHERE id = ?`, [empId], (err, emp) => {
    if (err || !emp) return res.status(404).json({ error: "Employee not found" });

    // Update employee status in database
    db.run(`UPDATE employees SET status = 'on-track' WHERE id = ?`, [empId]);

    // Update standup logs to clear active blocker and set status to on-track
    db.run(
      `UPDATE standup_logs SET status = 'on-track', blockers = NULL, risk_level = 'low'
       WHERE employee_id = ?`,
      [empId],
      async function (updateErr) {
        if (updateErr) return res.status(500).json({ error: updateErr.message });

        const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        
        // Log to activity log
        db.run(
          `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
          [
            'resolution',
            `Blocker Resolved: ${emp.name}`,
            `Senior marked blocker as resolved on dashboard. ${note ? 'Note: ' + note : ''}`,
            timeNow
          ]
        );

        // Send Telegram notification to the employee
        if (emp.telegram_id) {
          await notifyEmployee(
            emp.telegram_id,
            `🎉 *Good news, ${emp.name}!*\n\n` +
            `Your senior lead has reviewed your standup and marked your blocker as *RESOLVED* on the DBVizier dashboard.\n\n` +
            `_You are all set to continue your planned tasks!_ 🚀`
          );
        }

        console.log(`✅ Blocker resolved for employee #${empId} (${emp.name})`);
        res.json({ success: true, message: `Blocker resolved for ${emp.name}` });
      }
    );
  });
});

// Send direct Telegram message/guidance to employee from senior dashboard
app.post('/api/employees/:id/message', async (req, res) => {
  const empId = req.params.id;
  const { message, senderTitle } = req.body || {};

  if (!message || message.trim().length === 0) {
    return res.status(400).json({ error: "Message content cannot be empty." });
  }

  db.get(`SELECT * FROM employees WHERE id = ?`, [empId], async (err, emp) => {
    if (err || !emp) return res.status(404).json({ error: "Employee not found." });

    if (!emp.telegram_id) {
      return res.status(400).json({ 
        error: `${emp.name} has not registered their Telegram Chat ID yet. Ask them to send /start to @Reqort_automation_bot first.` 
      });
    }

    const title = senderTitle || "Senior Lead";
    const telegramText = 
      `📩 *Direct Message from ${title}:*\n\n` +
      `${message.trim()}\n\n` +
      `_Sent from DBVizier Command Center_`;

    const delivered = await notifyEmployee(emp.telegram_id, telegramText);
    const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Log to activity logs
    db.run(
      `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
      [
        'message',
        `Direct Message: ${emp.name}`,
        `Lead dispatched guidance: "${message.trim().slice(0, 75)}${message.length > 75 ? '...' : ''}"`,
        timeNow
      ]
    );

    if (delivered) {
      res.json({ success: true, message: `Message delivered directly to ${emp.name} on Telegram!` });
    } else {
      res.status(500).json({ error: `Could not deliver message to ${emp.name} on Telegram.` });
    }
  });
});

// 4. Trigger Standup Prompt immediately
app.post('/api/trigger-standup', async (req, res) => {
  const result = await promptAllEmployees();
  res.json({ message: "Standup prompt sent to employees via Telegram", result });
});

// 5. Automations config
app.get('/api/automations', (req, res) => {
  db.all(`SELECT * FROM automations_config`, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

app.post('/api/automations/:id', (req, res) => {
  const { title, trigger_time, questions, nudge_time, is_active, days } = req.body;
  const id = req.params.id;

  let questionsJson = questions;
  if (Array.isArray(questions)) {
    questionsJson = JSON.stringify(questions);
  } else if (typeof questions === 'string' && questions.trim().length > 0 && !questions.startsWith('[')) {
    const qArray = questions.split('\n').map(q => q.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean);
    questionsJson = JSON.stringify(qArray);
  }

  db.run(
    `UPDATE automations_config 
     SET title = COALESCE(?, title),
         trigger_time = COALESCE(?, trigger_time),
         questions = COALESCE(?, questions),
         nudge_time = COALESCE(?, nudge_time),
         is_active = COALESCE(?, is_active),
         days = COALESCE(?, days)
     WHERE id = ?`,
    [title || null, trigger_time || null, questionsJson || null, nudge_time || null, is_active !== undefined ? is_active : null, days || null, id],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });
      console.log(`⏰ Automation #${id} updated: days=${days || 'unchanged'}, questions=${questionsJson || 'unchanged'}, time=${trigger_time || 'unchanged'}`);
      res.json({ success: true, message: `Automation #${id} updated successfully.` });
    }
  );
});

// Trigger a specific automation rule on demand
app.post('/api/automations/:id/trigger', async (req, res) => {
  const autoId = parseInt(req.params.id);
  const result = await dispatchAutomationRule(autoId);

  const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const triggerDesc = result.message || `Executed rule on demand from dashboard at ${timeNow}. Dispatched to ${result.count || 0} employee(s).`;
  db.run(
    `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
    ['cron', `Manual Trigger: ${result.title || 'Standup Rule'}`, triggerDesc, timeNow]
  );

  res.json({ success: true, message: result.message || `✓ "${result.title || 'Automation'}" triggered! Prompts dispatched to Telegram.`, result });
});

// Department Question Templates API
app.get('/api/department-templates', (req, res) => {
  db.all(`SELECT * FROM department_templates ORDER BY id ASC`, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows || []);
  });
});

app.post('/api/department-templates/:department', (req, res) => {
  const department = req.params.department;
  const { title, description, questions } = req.body;

  let questionsJson = questions;
  if (Array.isArray(questions)) {
    questionsJson = JSON.stringify(questions);
  } else if (typeof questions === 'string' && questions.trim().length > 0 && !questions.startsWith('[')) {
    const qArray = questions.split('\n').map(q => q.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean);
    questionsJson = JSON.stringify(qArray);
  }

  const nowStr = new Date().toISOString();
  db.run(
    `INSERT INTO department_templates (department, title, description, questions, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(department) DO UPDATE SET
       title = COALESCE(excluded.title, department_templates.title),
       description = COALESCE(excluded.description, department_templates.description),
       questions = COALESCE(excluded.questions, department_templates.questions),
       updated_at = excluded.updated_at`,
    [department, title || `${department} Team`, description || '', questionsJson || '[]', nowStr],
    function (err) {
      if (err) return res.status(500).json({ error: err.message });

      const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      db.run(
        `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
        ['config', `Template Saved: ${department}`, `Updated standup question template for ${department} department.`, timeNow]
      );

      console.log(`📋 Department standup template for "${department}" updated.`);
      res.json({ success: true, message: `Questions for ${department} department saved successfully.` });
    }
  );
});

// 6. Activity log
app.get('/api/activity', (req, res) => {
  db.all(`SELECT * FROM activity_logs ORDER BY id DESC LIMIT 20`, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});

// 7. Dynamic Telegram Bot Token configuration & Hot Connect
app.post('/api/config/telegram-token', (req, res) => {
  const { token } = req.body;
  if (!token || token.trim().length < 10) {
    return res.status(400).json({ error: "Please provide a valid Telegram bot token from @BotFather." });
  }

  const cleanToken = token.trim();

  // Update .env file on disk
  try {
    const envPath = path.join(__dirname, '.env');
    let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8') : '';
    if (envContent.includes('TELEGRAM_BOT_TOKEN=')) {
      envContent = envContent.replace(/TELEGRAM_BOT_TOKEN=.*/, `TELEGRAM_BOT_TOKEN=${cleanToken}`);
    } else {
      envContent += `\nTELEGRAM_BOT_TOKEN=${cleanToken}\n`;
    }
    fs.writeFileSync(envPath, envContent, 'utf-8');
  } catch (err) {
    console.error("Error writing to .env:", err.message);
  }

  // Hot connect bot
  initBot(cleanToken);
  res.json({ success: true, message: "Bot token updated and Telegram Bot is now connected and listening!" });
});

// Serve frontend
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🚀 DBVizier System is running at: http://localhost:${PORT}`);
  console.log(`📊 AI Standup & Employee Intelligence Active`);
  console.log(`🤖 Telegram Bot Module Initialized`);
  console.log(`======================================================\n`);
});
