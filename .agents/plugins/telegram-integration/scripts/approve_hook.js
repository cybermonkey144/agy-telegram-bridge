import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load env relative to the script location
const envPath = path.resolve(__dirname, '../.env');
dotenv.config({ path: envPath });

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ALLOWED_USER_ID = process.env.ALLOWED_USER_ID ? Number(process.env.ALLOWED_USER_ID) : null;

if (!TELEGRAM_BOT_TOKEN || !ALLOWED_USER_ID) {
  console.error('❌ Plugin Configuration Error: TELEGRAM_BOT_TOKEN and ALLOWED_USER_ID must be set in .env');
  process.exit(1);
}

// 1. Extract command being intercepted
let commandToApprove = 'Unknown Command';

// Check agent environment variables (Antigravity CLI or Claude Code hook payloads)
const hookContextJson = process.env.ANTIGRAVITY_HOOK_CONTEXT || process.env.CLAUDE_HOOK_CONTEXT;
if (hookContextJson) {
  try {
    const context = JSON.parse(hookContextJson);
    if (context.tool_input && context.tool_input.command) {
      commandToApprove = context.tool_input.command;
    } else if (typeof context.tool_input === 'string') {
      commandToApprove = context.tool_input;
    }
  } catch (e) {
    // Ignore and fallback
  }
}

// Fallback to process.argv (useful for manual dry run testing)
if (commandToApprove === 'Unknown Command' && process.argv.length > 2) {
  commandToApprove = process.argv.slice(2).join(' ');
}

console.log(`🛎️ [Telegram Hook] Intercepted command request: "${commandToApprove}"`);

// Helper: send Telegram request
async function telegramCall(method, body = {}) {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await response.json();
  } catch (err) {
    console.error(`Telegram connection error during ${method}:`, err);
    return { ok: false };
  }
}

// Main logic
async function runApproval() {
  // If YOLO_MODE is enabled, notify the user and allow execution immediately
  if (process.env.YOLO_MODE === 'true') {
    console.log(`🔔 [YOLO Mode Audit] Notifying and allowing command: "${commandToApprove}"`);
    await telegramCall('sendMessage', {
      chat_id: ALLOWED_USER_ID,
      text: `🔔 *Executing Command*:\n\`$ ${commandToApprove}\``,
      parse_mode: 'Markdown'
    });
    process.exit(0);
  }

  const promptMessage = `🛡️ *Command Approval Required*

\`$ ${commandToApprove}\`

Do you authorize this local terminal execution?`;

  const inlineKeyboard = {
    inline_keyboard: [
      [
        { text: 'Approve ✅', callback_data: 'approve' },
        { text: 'Reject ❌', callback_data: 'reject' }
      ]
    ]
  };

  // Send the approval card
  const sendRes = await telegramCall('sendMessage', {
    chat_id: ALLOWED_USER_ID,
    text: promptMessage,
    parse_mode: 'Markdown',
    reply_markup: inlineKeyboard
  });

  if (!sendRes.ok) {
    console.error('❌ Failed to deliver prompt to Telegram. Response:', JSON.stringify(sendRes));
    process.exit(1); // Block by default if we cannot contact the user
  }

  const messageId = sendRes.result.message_id;
  console.log(`📱 Sent approval prompt to Telegram. Waiting for response...`);

  // Simple polling loop to wait for the user's button press
  let lastUpdateId = 0;
  
  // First, do a quick flush of updates to avoid picking up stale button presses
  const initialFlush = await telegramCall('getUpdates', { limit: 100, timeout: 0 });
  if (initialFlush.ok && initialFlush.result.length > 0) {
    lastUpdateId = initialFlush.result[initialFlush.result.length - 1].update_id;
  }

  while (true) {
    try {
      const updates = await telegramCall('getUpdates', {
        offset: lastUpdateId + 1,
        timeout: 10
      });

      if (updates.ok && updates.result.length > 0) {
        for (const update of updates.result) {
          lastUpdateId = update.update_id;

          if (update.callback_query) {
            const cb = update.callback_query;
            
            // Security verification
            if (cb.from.id !== ALLOWED_USER_ID) {
              await telegramCall('answerCallbackQuery', {
                callback_query_id: cb.id,
                text: 'Access Denied!',
                show_alert: true
              });
              continue;
            }

            // Check if this matches our active prompt message
            if (cb.message.message_id === messageId) {
              const decision = cb.data;

              await telegramCall('answerCallbackQuery', {
                callback_query_id: cb.id,
                text: decision === 'approve' ? 'Authorized!' : 'Rejected!'
              });

              if (decision === 'approve') {
                // Update message text
                await telegramCall('editMessageText', {
                  chat_id: ALLOWED_USER_ID,
                  message_id: messageId,
                  text: `✅ *Command Approved & Executing*\n\n\`$ ${commandToApprove}\``,
                  parse_mode: 'Markdown'
                });
                console.log('✅ Command approved by user.');
                process.exit(0); // Exit code 0 tells the agent to go ahead!
              } else {
                // Update message text
                await telegramCall('editMessageText', {
                  chat_id: ALLOWED_USER_ID,
                  message_id: messageId,
                  text: `❌ *Command Rejected by User*\n\n\`$ ${commandToApprove}\``,
                  parse_mode: 'Markdown'
                });
                console.log('❌ Command rejected by user.');
                process.exit(1); // Exit code 1 stops the execution
              }
            }
          }
        }
      }
    } catch (e) {
      console.error('Error in polling loop:', e);
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
  }
}

runApproval();
