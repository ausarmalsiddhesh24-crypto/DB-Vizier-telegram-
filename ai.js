/**
 * AI Parsing Module for DBVizier
 * Parses conversational junior employee replies on Telegram into structured standup records.
 */

async function parseStandupMessage(rawMessage, employeeName) {
  // 1. Try OpenAI if OPENAI_API_KEY is supplied
  if (process.env.OPENAI_API_KEY) {
    try {
      return await parseWithOpenAI(rawMessage, employeeName);
    } catch (err) {
      console.warn("OpenAI API call failed, falling back:", err.message);
    }
  }

  // 2. Try Google Gemini if GEMINI_API_KEY is supplied
  if (process.env.GEMINI_API_KEY) {
    try {
      return await parseWithGemini(rawMessage, employeeName);
    } catch (err) {
      console.warn("Gemini API call failed, falling back:", err.message);
    }
  }

  // 3. Fallback to built-in intelligent local NLP heuristic parser (always works offline & free)
  return parseWithLocalHeuristics(rawMessage);
}

function parseWithLocalHeuristics(text) {
  // Normalize inline markers like "Today:", "Blocked:", "Yesterday:" onto new lines if on same line
  let normalized = text
    .replace(/(?:\s|^)(today|plan|working on)[:\-]/gi, '\nToday: ')
    .replace(/(?:\s|^)(yesterday|completed|done)[:\-]/gi, '\nYesterday: ')
    .replace(/(?:\s|^)(blocker|blocked|impediment)[:\-]/gi, '\nBlocker: ')
    .replace(/(\.\s+)(today|yesterday|blocked)/gi, '$1\n$2');

  const lines = normalized.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const lower = text.toLowerCase();

  let yesterday = [];
  let today = [];
  let blockers = [];

  const blockerKeywords = ["blocked", "blocker", "waiting on", "waiting for", "stuck", "permission", "credentials", "need access", "missing", "delay"];

  // Check if text is a numbered list matching questions (e.g. "1. ... 2. ... 3. ...")
  const numberedLines = [];
  lines.forEach(line => {
    const numMatch = line.match(/^(\d+)[\.\)]\s*(.+)$/);
    if (numMatch) {
      numberedLines.push({ num: parseInt(numMatch[1]), text: numMatch[2].trim() });
    }
  });

  if (numberedLines.length >= 2) {
    numberedLines.forEach(item => {
      const iLower = item.text.toLowerCase();
      const isNone = iLower.includes("none") || iLower.includes("no blocker") || iLower.includes("nothing") || iLower === "no" || iLower === "na" || iLower === "n/a";

      if (item.num === 1) {
        yesterday.push(item.text);
      } else if (item.num === 2) {
        today.push(item.text);
      } else if (item.num === 3) {
        if (!isNone && blockerKeywords.some(k => iLower.includes(k))) {
          blockers.push(item.text);
        } else if (!isNone && !iLower.includes("on track") && !iLower.includes("all good")) {
          blockers.push(item.text);
        }
      } else {
        if (blockerKeywords.some(k => iLower.includes(k)) && !isNone) {
          blockers.push(item.text);
        } else {
          today.push(item.text);
        }
      }
    });
  } else {
    let currentSection = null;

    for (const line of lines) {
      const lLower = line.toLowerCase();
      if (lLower.startsWith("yesterday") || lLower.startsWith("done:") || lLower.startsWith("completed:")) {
        currentSection = "yesterday";
        const clean = line.replace(/^(yesterday|done|completed)[:\s\-]*/i, '').trim();
        if (clean) yesterday.push(clean);
      } else if (lLower.startsWith("today") || lLower.startsWith("plan:") || lLower.startsWith("working on:")) {
        currentSection = "today";
        const clean = line.replace(/^(today|plan|working on)[:\s\-]*/i, '').trim();
        if (clean) today.push(clean);
      } else if (lLower.startsWith("blocker") || lLower.startsWith("blocked:") || lLower.startsWith("impediment:")) {
        currentSection = "blocker";
        const clean = line.replace(/^(blocker|blocked|impediment)[:\s\-]*/i, '').trim();
        if (clean && !lLower.includes("no blocker") && !lLower.includes("none")) blockers.push(clean);
      } else {
        const bulletClean = line.replace(/^[\*\-\•\d\.\)]+\s*/, '').trim();
        if (currentSection === "yesterday") {
          yesterday.push(bulletClean);
        } else if (currentSection === "today") {
          today.push(bulletClean);
        } else if (currentSection === "blocker") {
          if (!lLower.includes("none") && !lLower.includes("no blocker")) blockers.push(bulletClean);
        } else {
          if (blockerKeywords.some(k => lLower.includes(k))) {
            blockers.push(bulletClean);
          } else if (lLower.includes("yesterday") || lLower.includes("finished")) {
            yesterday.push(bulletClean);
          } else {
            today.push(bulletClean);
          }
        }
      }
    }
  }

  // Fallback sentence splitting if sections are empty
  if (yesterday.length === 0 || today.length === 0) {
    const sentences = text.split(/[.;\n]/).map(s => s.trim()).filter(Boolean);
    sentences.forEach(s => {
      const sLower = s.toLowerCase();
      if (blockerKeywords.some(k => sLower.includes(k))) {
        if (!blockers.includes(s) && !sLower.includes("no blocker") && !sLower.includes("none")) blockers.push(s);
      } else if (sLower.includes("yesterday") || sLower.includes("finished") || sLower.includes("completed")) {
        if (!yesterday.includes(s)) yesterday.push(s);
      } else if (sLower.includes("today") || sLower.includes("will") || sLower.includes("working")) {
        if (!today.includes(s)) today.push(s);
      }
    });
  }

  const isBlocked = blockers.length > 0 && !lower.includes("no blocker") && !lower.includes("none");
  const finalBlockerStr = isBlocked ? blockers.join("; ") : null;

  return {
    yesterday_tasks: yesterday.length > 0 ? yesterday : ["Daily sprint tasks completed"],
    today_tasks: today.length > 0 ? today : ["Ongoing sprint deliverables"],
    blockers: finalBlockerStr,
    status: isBlocked ? "blocked" : "on-track",
    risk_level: isBlocked ? (lower.includes("urgent") || lower.includes("credentials") ? "high" : "medium") : "low"
  };
}

async function parseWithGemini(rawMessage, employeeName) {
  // Structure for Google Gemini API
  const prompt = `You are an AI standup parser. Extract structured standup info from this junior employee reply:
Employee: ${employeeName}
Message: "${rawMessage}"

Return ONLY valid JSON matching this schema:
{
  "yesterday_tasks": ["array of completed task strings"],
  "today_tasks": ["array of planned task strings"],
  "blockers": "string describing blocker or null if none",
  "status": "blocked" or "on-track",
  "risk_level": "low" or "medium" or "high"
}`;

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json" }
    })
  });

  const data = await response.json();
  const textOutput = data.candidates?.[0]?.content?.parts?.[0]?.text;
  return JSON.parse(textOutput);
}

async function parseWithOpenAI(rawMessage, employeeName) {
  // Structure for OpenAI GPT API
  const prompt = `You are an AI standup parser. Extract structured standup info from this junior employee reply:
Employee: ${employeeName}
Message: "${rawMessage}"

Return ONLY valid JSON matching this schema:
{
  "yesterday_tasks": ["array of completed task strings"],
  "today_tasks": ["array of planned task strings"],
  "blockers": "string describing blocker or null if none",
  "status": "blocked" or "on-track",
  "risk_level": "low" or "medium" or "high"
}`;

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0.2
    })
  });

  const data = await response.json();
  const textOutput = data.choices?.[0]?.message?.content;
  return JSON.parse(textOutput);
}

/**
 * AI Sentiment & Burnout Risk Analyzer
 * Detects chronic blockers, frustration/stress keywords, and prolonged impediments.
 */
function analyzeBurnoutRisk(logs, employeeName) {
  if (!logs || logs.length === 0) {
    return {
      riskLevel: "low",
      score: 12,
      badge: "HEALTHY",
      consecutiveBlockedDays: 0,
      reason: "Sprint progress is steady with zero chronic blockers.",
      recommendation: "All systems green. Keep up the cadence."
    };
  }

  // Count consecutive blocked days starting from the latest
  let consecutiveBlockedDays = 0;
  for (const log of logs) {
    if (log.status === 'blocked' || (log.blockers && log.blockers.trim().length > 0)) {
      consecutiveBlockedDays++;
    } else {
      break;
    }
  }

  const latestLog = logs[0] || {};
  const isCurrentlyBlocked = latestLog.status === 'blocked' || (latestLog.blockers && latestLog.blockers.trim().length > 0);
  const rawText = ((latestLog.raw_message || '') + ' ' + (latestLog.blockers || '')).toLowerCase();

  const stressKeywords = [
    "overwhelmed", "struggling", "stuck", "confused", "exhausted",
    "working late", "no progress", "frustrated", "impossible", "blocked again"
  ];
  const hasStressSentiment = isCurrentlyBlocked && stressKeywords.some(kw => rawText.includes(kw));

  let riskLevel = "low";
  let score = 15;
  let badge = "HEALTHY";
  let reason = "Sprint progress is steady with zero chronic blockers.";
  let recommendation = "All systems green. Keep up the cadence.";

  if (consecutiveBlockedDays >= 2 || (consecutiveBlockedDays >= 1 && hasStressSentiment)) {
    riskLevel = "high";
    score = 85;
    badge = "ATTENTION NEEDED";
    reason = `Blocked for ${consecutiveBlockedDays} consecutive check-ins${hasStressSentiment ? ' with stress/frustration indicators' : ''}.`;
    recommendation = `1-on-1 Recommended. Pair with senior engineer to unblock immediately.`;
  } else if (consecutiveBlockedDays === 1 || (isCurrentlyBlocked && hasStressSentiment)) {
    riskLevel = "medium";
    score = 55;
    badge = "ACTIVE BLOCKER";
    reason = `Facing an active blocker today (${latestLog.blockers || 'impediment reported'}).`;
    recommendation = `Send guidance via Telegram DM or review required access permissions.`;
  }

  return {
    riskLevel,
    score,
    badge,
    consecutiveBlockedDays,
    reason,
    recommendation,
    hasStressSentiment
  };
}

module.exports = { parseStandupMessage, analyzeBurnoutRisk };
