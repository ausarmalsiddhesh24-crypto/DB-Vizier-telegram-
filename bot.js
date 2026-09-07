require('dotenv').config();
const { Telegraf } = require('telegraf');
const { db } = require('./db');
const { parseStandupMessage } = require('./ai');

let bot = null;

function initBot(customToken) {
  if (customToken) {
    process.env.TELEGRAM_BOT_TOKEN = customToken;
  }
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || token.trim() === '' || token.includes('your_token_here')) {
    console.log("ℹ️  TELEGRAM_BOT_TOKEN not configured in .env. Bot simulator is enabled in dashboard.");
    return null;
  }

  if (bot) {
    try { bot.stop(); } catch (e) {}
    bot = null;
  }

  try {
    bot = new Telegraf(token.trim());

    // Welcome command
    bot.start(async (ctx) => {
      const from = ctx.from;
      const username = from.username ? `@${from.username}` : from.first_name;
      const chatId = from.id.toString();

      // Check or register employee
      db.get(`SELECT * FROM employees WHERE telegram_id = ? OR telegram_handle = ?`, [chatId, username], async (err, emp) => {
        let userDept = 'Engineering';
        if (!emp) {
          // Auto register new junior
          db.run(
            `INSERT INTO employees (name, telegram_id, telegram_handle, role, department, initials, status) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [from.first_name + (from.last_name ? ' ' + from.last_name : ''), chatId, username, 'Junior Developer', 'Engineering', from.first_name.slice(0, 2).toUpperCase(), 'on-track']
          );
        } else {
          // Update chat id if needed
          userDept = emp.department || 'Engineering';
          db.run(`UPDATE employees SET telegram_id = ? WHERE id = ?`, [chatId, emp.id]);
        }

        await ctx.reply(
          `👋 *Welcome to DBVizier Standup Bot, ${from.first_name}!*\n\n` +
          `🏢 Department: *${userDept}*\n` +
          `✅ You are connected to DBVizier telemetry.\n\n` +
          `_Standup questions will be sent automatically at your team's scheduled trigger time._\n\n` +
          `• Type /standup to submit your daily update at any time.\n` +
          `• Type /status to review today's submission.`,
          { parse_mode: 'Markdown' }
        );
      });
    });

    // Standup command
    bot.command('standup', (ctx) => {
      const chatId = ctx.from.id.toString();
      const username = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name;

      db.get(`SELECT department FROM employees WHERE telegram_id = ? OR LOWER(telegram_handle) = LOWER(?)`, [chatId, username], async (err, emp) => {
        const dept = emp?.department || 'Engineering';
        const questionsPrompt = await getStandupQuestionsPrompt(dept);
        await ctx.reply(
          `📝 *Please reply with your daily update (${dept}):*\n\n` +
          `${questionsPrompt}\n\n` +
          `_Reply directly with your answers (e.g. 1. ... 2. ... 3. ...)_`,
          { parse_mode: 'Markdown' }
        );
      });
    });

    // Status command
    bot.command('status', (ctx) => {
      const chatId = ctx.from.id.toString();
      const todayStr = new Date().toLocaleDateString('en-CA');

      db.get(
        `SELECT e.name, s.status, s.yesterday_tasks, s.today_tasks, s.blockers, s.submitted_at
         FROM employees e
         LEFT JOIN standup_logs s ON e.id = s.employee_id AND s.date = ?
         WHERE e.telegram_id = ?
         ORDER BY s.id DESC LIMIT 1`,
        [todayStr, chatId],
        (err, row) => {
          if (!row || !row.status) {
            return ctx.reply(
              `ℹ️ You haven't submitted today's standup check-in yet.\n\nType /standup or reply with your updates to submit now!`,
              { parse_mode: 'Markdown' }
            );
          }

          let yesterday = [];
          let today = [];
          try { yesterday = JSON.parse(row.yesterday_tasks || '[]'); } catch (e) {}
          try { today = JSON.parse(row.today_tasks || '[]'); } catch (e) {}

          let msg = `📊 *Today's Standup Status for ${row.name}:*\n\n`;
          msg += `🕒 *Submitted at:* ${row.submitted_at || 'Recorded'}\n`;
          msg += `📌 *Status:* ${row.status.toUpperCase()}\n\n`;
          msg += `✅ *Accomplished Yesterday:*\n${yesterday.map(t => `• ${t}`).join('\n') || '• Sprint deliverables'}\n\n`;
          msg += `🎯 *Planned Today:*\n${today.map(t => `• ${t}`).join('\n') || '• Backlog tasks'}\n\n`;
          if (row.blockers) {
            msg += `⚠️ *Blockers:* ${row.blockers}\n`;
          } else {
            msg += `✨ *Blockers:* None reported\n`;
          }
          ctx.reply(msg, { parse_mode: 'Markdown' });
        }
      );
    });

    // Help command
    bot.help((ctx) => {
      ctx.reply("Commands:\n/standup - Submit your daily standup\n/status - Check your today's submitted status\n/help - View commands");
    });

    // Handle all incoming text messages from juniors
    bot.on('text', async (ctx) => {
      const text = ctx.message.text;
      if (text.startsWith('/')) return; // ignore other commands

      const from = ctx.from;
      const chatId = from.id.toString();
      const username = from.username ? `@${from.username}` : from.first_name;

      // Find or auto-register employee (case-insensitive handle match)
      db.get(`SELECT * FROM employees WHERE telegram_id = ? OR LOWER(telegram_handle) = LOWER(?)`, [chatId, username], async (err, emp) => {
        let empName = emp ? emp.name : (from.first_name + (from.last_name ? ' ' + from.last_name : ''));
        let empId = emp ? emp.id : null;

        const handleSave = async (targetEmpId, name) => {
          // Parse with AI
          const parsed = await parseStandupMessage(text, name);
          const todayStr = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
          const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

          // Save or update today's standup log
          db.run(
            `INSERT INTO standup_logs (employee_id, date, raw_message, yesterday_tasks, today_tasks, blockers, status, risk_level, submitted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              targetEmpId,
              todayStr,
              text,
              JSON.stringify(parsed.yesterday_tasks),
              JSON.stringify(parsed.today_tasks),
              parsed.blockers,
              parsed.status,
              parsed.risk_level,
              timeNow
            ]
          );

          // Update employee status & chat ID
          db.run(`UPDATE employees SET status = ?, telegram_id = ? WHERE id = ?`, [parsed.status, chatId, targetEmpId]);

          // Add to activity log
          db.run(
            `INSERT INTO activity_logs (type, title, description, timestamp) VALUES (?, ?, ?, ?)`,
            [
              parsed.status === 'blocked' ? 'blocker' : 'submission',
              `Telegram Check-in: ${name}`,
              `Classified as ${parsed.status.toUpperCase()} (${parsed.blockers ? 'Blocker: ' + parsed.blockers : 'No blockers'})`,
              timeNow
            ]
          );

          // Friendly confirmation back to employee
          let replyMsg = `✅ *Standup Received & Recorded!*\n\n`;
          replyMsg += `📌 *Yesterday:*\n${parsed.yesterday_tasks.map(t => `• ${t}`).join('\n')}\n\n`;
          replyMsg += `🎯 *Today:*\n${parsed.today_tasks.map(t => `• ${t}`).join('\n')}\n\n`;
          if (parsed.blockers) {
            replyMsg += `⚠️ *Blocker Flagged:* ${parsed.blockers}\n_Your lead has been notified on the DBVizier dashboard._`;
          } else {
            replyMsg += `✨ *Blockers:* None reported. Have a productive day!`;
          }

          await ctx.reply(replyMsg, { parse_mode: 'Markdown' });
        };

        if (!empId) {
          // Automatically register this Telegram user into DBVizier!
          db.run(
            `INSERT INTO employees (name, telegram_id, telegram_handle, role, department, initials, status) VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [empName, chatId, username, 'Junior Developer', 'Engineering', from.first_name.slice(0, 2).toUpperCase(), 'on-track'],
            function (insertErr) {
              if (insertErr) return console.error("Error auto-registering employee:", insertErr);
              handleSave(this.lastID, empName);
            }
          );
        } else {
          handleSave(empId, empName);
        }
      });
    });

    bot.launch({ dropPendingUpdates: true })
      .catch(err => console.error("Error launching Telegram Bot:", err.message));
    console.log("🚀 Telegram Bot @Reqort_automation_bot is live and listening for standups!");

    process.once('SIGINT', () => bot.stop('SIGINT'));
    process.once('SIGTERM', () => bot.stop('SIGTERM'));

  } catch (e) {
    console.error("Failed to initialize Telegraf:", e.message);
  }

  return bot;
}

// Helper: Fetch custom standup questions dynamically from SQLite (department-aware)
async function getStandupQuestionsPrompt(department) {
  return new Promise((resolve) => {
    const defaultQuestions = [
      "What did you accomplish yesterday?",
      "What are your core tasks for today?",
      "Are there any blockers or dependencies stopping you?"
    ];

    if (department) {
      db.get(`SELECT questions FROM department_templates WHERE LOWER(department) = LOWER(?)`, [department], (dErr, dRow) => {
        if (!dErr && dRow && dRow.questions) {
          try {
            const parsed = JSON.parse(dRow.questions);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const emojis = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];
              const formatted = parsed.map((q, idx) => `${emojis[idx] || (idx + 1) + '.'} ${q}`).join('\n');
              return resolve(formatted);
            }
          } catch (e) {}
        }

        // Fallback to automations_config rule #1
        fallbackToDefaultAuto();
      });
    } else {
      fallbackToDefaultAuto();
    }

    function fallbackToDefaultAuto() {
      db.get(`SELECT questions FROM automations_config WHERE id = 1`, (err, row) => {
        let questionsList = defaultQuestions;
        if (row && row.questions) {
          try {
            const parsed = JSON.parse(row.questions);
            if (Array.isArray(parsed) && parsed.length > 0) {
              questionsList = parsed;
            } else if (typeof row.questions === 'string') {
              questionsList = row.questions.split('\n').map(q => q.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean);
            }
          } catch (e) {
            questionsList = row.questions.split('\n').map(q => q.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean);
          }
        }

        const emojis = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];
        const formatted = questionsList.map((q, idx) => `${emojis[idx] || (idx + 1) + '.'} ${q}`).join('\n');
        resolve(formatted);
      });
    }
  });
}

// Function to trigger automated standup questions to all connected juniors
async function promptAllEmployees() {
  return dispatchAutomationRule(1);
}

// Function to nudge employees who have NOT submitted standup today
async function nudgePendingEmployees() {
  return dispatchAutomationRule(2);
}

// Universal Automation Dispatcher: handles any configured rule (Standup check-in, Nudge, Weekly digest, Custom) with Department-Specific Templates
async function dispatchAutomationRule(automationId = 1) {
  if (!bot) {
    console.log(`[Simulation] Triggering automation #${automationId}...`);
    return { success: true, count: 5, simulated: true };
  }

  return new Promise((resolve) => {
    db.get(`SELECT * FROM automations_config WHERE id = ?`, [automationId], async (err, auto) => {
      if (err || !auto) return resolve({ success: false, error: "Rule not found" });

      let defaultQuestionsList = [];
      try {
        const parsed = JSON.parse(auto.questions);
        if (Array.isArray(parsed) && parsed.length > 0) {
          defaultQuestionsList = parsed;
        } else if (typeof auto.questions === 'string') {
          defaultQuestionsList = auto.questions.split('\n').map(q => q.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean);
        }
      } catch (e) {
        defaultQuestionsList = auto.questions ? auto.questions.split('\n').map(q => q.replace(/^\d+[\.\)]\s*/, '').trim()).filter(Boolean) : [];
      }

      if (defaultQuestionsList.length === 0) {
        defaultQuestionsList = [
          "What did you accomplish yesterday?",
          "What are your core tasks for today?",
          "Are there any blockers or dependencies stopping you?"
        ];
      }

      const isNudge = auto.id === 2 || auto.title.toLowerCase().includes('nudge') || auto.title.toLowerCase().includes('reminder');

      // Fetch all department-specific templates
      db.all(`SELECT department, questions FROM department_templates`, (dtErr, deptRows) => {
        const deptMap = {};
        (deptRows || []).forEach(dr => {
          try {
            const p = JSON.parse(dr.questions);
            if (Array.isArray(p) && p.length > 0) {
              deptMap[dr.department.toLowerCase()] = p;
            }
          } catch (e) {}
        });

        // Fetch real connected Telegram users (filtering placeholder demo IDs)
        // If this is a Nudge/Reminder, ONLY select employees who haven't submitted today's standup!
        const todayDateStr = new Date().toLocaleDateString('en-CA'); // e.g. "2026-09-07"
        let empQuery = `SELECT * FROM employees WHERE telegram_id IS NOT NULL AND length(telegram_id) >= 6 AND telegram_id NOT IN ('1001','1002','1003','1004','1005')`;
        const queryParams = [];

        if (isNudge) {
          empQuery += ` AND id NOT IN (
            SELECT employee_id FROM standup_logs 
            WHERE date = ? AND (submitted_at IS NOT NULL OR (raw_message IS NOT NULL AND trim(raw_message) != ''))
          )`;
          queryParams.push(todayDateStr);
        }

        db.all(empQuery, queryParams, async (empErr, rows) => {
          let employeesToMessage = rows || [];

          if (isNudge) {
            console.log(`🔔 Automation #${auto.id} ("${auto.title}") filtering for UNANSWERED employees on ${todayDateStr}. Pending count: ${employeesToMessage.length}`);
            if (employeesToMessage.length === 0) {
              console.log(`🎉 [Nudge Skipped] All connected employees have already answered today's standup! No reminders dispatched.`);
              return resolve({
                success: true,
                count: 0,
                title: auto.title,
                message: "✓ All connected employees have already answered today's standup! No nudges needed."
              });
            }
          } else {
            console.log(`📢 Automation #${auto.id} ("${auto.title}") target recipients:`, employeesToMessage.map(e => `${e.name} [${e.department || 'Engineering'}] (${e.telegram_id})`));
            if (employeesToMessage.length === 0) {
              console.warn("⚠️ No real connected Telegram users found to receive automation. Ensure employees sent /start to bot.");
              return resolve({
                success: true,
                count: 0,
                title: auto.title,
                message: "No connected Telegram users found. Ensure employees sent /start to bot."
              });
            }
          }

          let sent = 0;
          const emojis = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];

          for (const emp of employeesToMessage) {
            try {
              let msgText;
              if (isNudge) {
                const nudgeMsg = defaultQuestionsList[0] || "Gentle reminder: Please complete your daily standup check-in!";
                msgText = `🔔 *Reminder for ${emp.name}*\n\n${nudgeMsg}\n\n_Reply directly with your updates or type /standup._ 🚀`;
              } else {
                const empDept = emp.department || 'Engineering';
                const empQuestions = (emp.department && deptMap[emp.department.toLowerCase()]) || defaultQuestionsList;
                const formattedQuestions = empQuestions.map((q, idx) => `${emojis[idx] || (idx + 1) + '.'} ${q}`).join('\n');
                msgText = `☀️ *${auto.title} · ${empDept}* (DBVizier)\n\nHello ${emp.name}! Please share your daily standup updates:\n\n${formattedQuestions}\n\n_Reply directly to this message to log your standup._`;
              }

              await bot.telegram.sendMessage(emp.telegram_id, msgText, { parse_mode: 'Markdown' });
              sent++;
              console.log(`📤 Automation #${auto.id} ("${auto.title}") delivered to ${emp.name} [${emp.department || 'Engineering'}] (${emp.telegram_id})`);
            } catch (sendErr) {
              console.warn(`Could not dispatch to ${emp.name} (${emp.telegram_id}):`, sendErr.message);
            }
          }

          resolve({
            success: true,
            count: sent,
            title: auto.title,
            message: `✓ "${auto.title}" sent to ${sent} employee(s).`
          });
        });
      });
    });
  });
}

// Send direct message or notification to employee
async function notifyEmployee(telegramId, message) {
  if (!bot || !telegramId) return false;
  try {
    await bot.telegram.sendMessage(telegramId, message, { parse_mode: 'Markdown' });
    return true;
  } catch (e) {
    try {
      // Fallback without parse_mode in case markdown special characters triggered an error
      await bot.telegram.sendMessage(telegramId, message.replace(/[*_`]/g, ''));
      return true;
    } catch (err2) {
      console.error("Failed to send telegram notification:", err2.message);
      return false;
    }
  }
}

module.exports = { initBot, promptAllEmployees, nudgePendingEmployees, notifyEmployee, dispatchAutomationRule };
