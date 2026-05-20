import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn, execSync } from 'child_process';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load secrets from the plugin's .env file
const envPath = path.resolve(__dirname, './.agents/plugins/telegram-integration/.env');
dotenv.config({ path: envPath });

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ALLOWED_USER_ID = process.env.ALLOWED_USER_ID ? Number(process.env.ALLOWED_USER_ID) : null;

// Basic configuration validation
if (!TELEGRAM_BOT_TOKEN || !ALLOWED_USER_ID) {
  console.error('\n❌ Configuration missing in plugin folder!');
  console.error('Please configure .agents/plugins/telegram-integration/.env first.');
  process.exit(1);
}

// 1. Determine which command to run (spawns agy or falls back to bash)
let cliCommand = 'agy';
try {
  // Check if 'agy' is installed in the system PATH
  execSync('which agy', { stdio: 'ignore' });
  console.log('✅ Found native "agy" command in system PATH.');
} catch (e) {
  // If not found, fall back to 'bash' so the user can still interact and run custom CLI operations!
  console.warn('⚠️ "agy" command not found in PATH. Falling back to spawning "bash" shell.');
  cliCommand = 'bash';
}

let cliProcess = null;
let isResetting = false;
let outputBuffer = '';
let flushTimer = null;

// Helper: send HTTP request to Telegram Bot API
async function telegramCall(method, body = {}) {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return await response.json();
  } catch (error) {
    console.error(`Telegram fetch error (${method}):`, error);
    return { ok: false };
  }
}

// Split long stdout messages to satisfy Telegram's 4096 character limit
function sendSplitMessages(chatId, text) {
  const limit = 3900;
  if (text.length <= limit) {
    return telegramCall('sendMessage', {
      chat_id: chatId,
      text: `\`\`\`\n${text}\n\`\`\``,
      parse_mode: 'Markdown'
    });
  }

  // Split by newline if possible
  const lines = text.split('\n');
  let currentChunk = '';

  for (const line of lines) {
    if (currentChunk.length + line.length + 1 > limit) {
      telegramCall('sendMessage', {
        chat_id: chatId,
        text: `\`\`\`\n${currentChunk}\n\`\`\``,
        parse_mode: 'Markdown'
      });
      currentChunk = line;
    } else {
      currentChunk = currentChunk ? `${currentChunk}\n${line}` : line;
    }
  }

  if (currentChunk) {
    telegramCall('sendMessage', {
      chat_id: chatId,
      text: `\`\`\`\n${currentChunk}\n\`\`\``,
      parse_mode: 'Markdown'
    });
  }
}

// Buffer output logs and send in aggregated chunks every 1.5 seconds to avoid spamming
function handleOutput(data) {
  const text = data.toString();
  process.stdout.write(text); // Mirror output locally on computer screen
  outputBuffer += text;

  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(async () => {
    if (outputBuffer.trim()) {
      await sendSplitMessages(ALLOWED_USER_ID, outputBuffer);
      outputBuffer = '';
    }
  }, 1500);
}

// Spawn the persistent CLI child process
function startCli() {
  if (cliProcess) {
    try {
      cliProcess.kill();
    } catch (e) {}
  }

  console.log(`🚀 Spawning persistent ${cliCommand} session...`);
  
  // Wrap with stdbuf -oL -eL to force line-buffering and prevent buffering issues in pipes
  cliProcess = spawn('stdbuf', ['-oL', '-eL', cliCommand], {
    cwd: '/home/clark/agy_zone',
    env: {
      ...process.env,
      FORCE_COLOR: '1' // Keep color ANSI logs readable
    }
  });

  cliProcess.stdout.on('data', handleOutput);
  cliProcess.stderr.on('data', handleOutput);

  cliProcess.on('close', (code, signal) => {
    console.log(`⚠️ Active session terminated with code: ${code}, signal: ${signal}`);
    
    if (isResetting) {
      isResetting = false;
      startCli();
      return;
    }

    telegramCall('sendMessage', {
      chat_id: ALLOWED_USER_ID,
      text: `⚠️ *Session Closed*: The background CLI process terminated (exit code: ${code}, signal: ${signal}).\nAutomatically restarting a fresh session...`,
      parse_mode: 'Markdown'
    });
    // Auto-restart
    setTimeout(startCli, 1000);
  });
}

// Polling loop for incoming Telegram prompts
async function runBridge() {
  let lastUpdateId = 0;
  console.log('\n=========================================');
  console.log('🤖 AgyMobile: Your Agentic Remote Shell');
  console.log(`🔒 Security active: Only responding to User ID ${ALLOWED_USER_ID}`);
  console.log(`🔌 Process Target: ${cliCommand}`);
  console.log('=========================================\n');

  // Welcome user on boot
  await telegramCall('sendMessage', {
    chat_id: ALLOWED_USER_ID,
    text: `🤖 *AgyMobile is online & connected!*\n\nI have spawned a persistent *${cliCommand}* session in the background.\n\n📱 *How to use:*\n• Just type any instruction to code, edit files, or chat.\n• Send \`/reset\` to wipe the current context and boot a fresh workspace.`,
    parse_mode: 'Markdown'
  });

  // Flush any old queued Telegram updates on boot
  const initialFlush = await telegramCall('getUpdates', { limit: 100, timeout: 0 });
  if (initialFlush.ok && initialFlush.result.length > 0) {
    lastUpdateId = initialFlush.result[initialFlush.result.length - 1].update_id;
  }

  // Start the background process
  startCli();

  while (true) {
    try {
      const updates = await telegramCall('getUpdates', {
        offset: lastUpdateId + 1,
        timeout: 30
      });

      if (updates.ok && updates.result.length > 0) {
        for (const update of updates.result) {
          lastUpdateId = update.update_id;

          if (update.message && update.message.text) {
            const msg = update.message;
            const fromId = msg.from.id;
            const prompt = msg.text.trim();

            // Security whitelisting gate
            if (fromId !== ALLOWED_USER_ID) {
              console.log(`[Security] Denied access attempt from User ID: ${fromId}`);
              await telegramCall('sendMessage', {
                chat_id: msg.chat.id,
                text: '❌ *Access Denied*: You are not authorized to use this remote bridge.'
              });
              continue;
            }

            console.log(`📬 [Telegram Message] -> Stdin: "${prompt}"`);

            // Check for /reset command
            if (prompt === '/reset' || prompt === '/restart') {
              await telegramCall('sendMessage', {
                chat_id: ALLOWED_USER_ID,
                text: '🧹 *Resetting*: Gracefully killing active session and rebooting clean workspace...',
                parse_mode: 'Markdown'
              });
              if (cliProcess) {
                isResetting = true;
                cliProcess.kill();
              } else {
                startCli();
              }
              continue;
            }

            // Pipe message straight into standard input of running child process
            if (cliProcess && cliProcess.stdin.writable) {
              cliProcess.stdin.write(prompt + '\n');
            } else {
              await telegramCall('sendMessage', {
                chat_id: ALLOWED_USER_ID,
                text: '❌ *Error*: The child process stdin is currently not writable. Re-spawning...'
              });
              startCli();
            }
          }
        }
      }
    } catch (err) {
      console.error('Error in bridge loop:', err);
      await new Promise(r => setTimeout(r, 4000));
    }
  }
}

// Boot the bridge
runBridge();
