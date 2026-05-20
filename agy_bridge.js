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

let hasStarted = false;
let accumulatedHistory = '';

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
async function sendSplitMessages(chatId, text) {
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
      await telegramCall('sendMessage', {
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
    await telegramCall('sendMessage', {
      chat_id: chatId,
      text: `\`\`\`\n${currentChunk}\n\`\`\``,
      parse_mode: 'Markdown'
    });
  }
}

// Spawns the CLI as a one-off execution and pipes outputs securely
async function runOneOffPrompt(chatId, prompt) {
  // Notify the user on Telegram that the bot is typing
  await telegramCall('sendChatAction', { chat_id: chatId, action: 'typing' });

  let args = [];
  if (cliCommand === 'agy') {
    args = ['--print', prompt];
    if (hasStarted) {
      args.push('--continue');
    } else {
      hasStarted = true;
    }
  } else {
    // Fallback to bash
    args = ['-c', prompt];
  }

  console.log(`🚀 Executing: ${cliCommand} ${args.map(a => '"' + a + '"').join(' ')}`);

  return new Promise((resolve) => {
    const p = spawn(cliCommand, args, {
      cwd: '/home/clark/agy_zone',
      env: { ...process.env, FORCE_COLOR: '0', TERM: 'dumb', CI: '1' }
    });

    let stdoutData = '';
    let stderrData = '';

    p.stdout.on('data', (d) => {
      const text = d.toString();
      process.stdout.write(text);
      stdoutData += text;
    });

    p.stderr.on('data', (d) => {
      const text = d.toString();
      process.stderr.write(text);
      stderrData += text;
    });

    p.on('close', async (code) => {
      console.log(`Process exited with code: ${code}`);
      
      let outputToSend = stdoutData;
      if (cliCommand === 'agy' && accumulatedHistory) {
        // Robust suffix matching: find the last 40 chars of history in the new output
        const histTrimmed = accumulatedHistory.trim();
        const suffixLength = Math.min(40, histTrimmed.length);
        const searchSuffix = histTrimmed.slice(-suffixLength);
        
        const splitIdx = outputToSend.lastIndexOf(searchSuffix);
        if (splitIdx !== -1) {
          outputToSend = outputToSend.substring(splitIdx + suffixLength).trim();
        } else {
          // Fallback if suffix not found
          const trimmedHist = histTrimmed;
          const trimmedOut = outputToSend.trim();
          if (trimmedOut.startsWith(trimmedHist)) {
            outputToSend = trimmedOut.substring(trimmedHist.length).trim();
          }
        }
      }
      
      if (cliCommand === 'agy' && stdoutData.trim()) {
        accumulatedHistory = stdoutData;
      }

      const finalOutput = outputToSend.trim() || stderrData.trim();
      if (finalOutput) {
        await sendSplitMessages(chatId, finalOutput);
      } else {
        await telegramCall('sendMessage', {
          chat_id: chatId,
          text: `👍 *Success*: Process executed and completed successfully (exit code: ${code}).`,
          parse_mode: 'Markdown'
        });
      }
      resolve();
    });

    // Close stdin immediately so the child process runs without waiting for EOF
    p.stdin.end();
  });
}

// Polling loop for incoming Telegram prompts
async function runBridge() {
  let lastUpdateId = 0;
  console.log('\n=========================================');
  console.log('🤖 Agy Telegram Bridge: Your Agentic Remote Shell');
  console.log(`🔒 Security active: Only responding to User ID ${ALLOWED_USER_ID}`);
  console.log(`🔌 Process Target: ${cliCommand} (Stateless Continue Mode)`);
  console.log('=========================================\n');

  // Welcome user on boot
  await telegramCall('sendMessage', {
    chat_id: ALLOWED_USER_ID,
    text: `🤖 *Agy Telegram Bridge is online & connected!*\n\nI have configured a seamless remote connection to *${cliCommand}* on your computer.\n\n📱 *How to use:*\n• Just type any instruction to code, edit files, or chat.\n• Send \`/reset\` to start a fresh conversation session.`,
    parse_mode: 'Markdown'
  });

  // Flush any old queued Telegram updates on boot
  const initialFlush = await telegramCall('getUpdates', { limit: 100, timeout: 0 });
  if (initialFlush.ok && initialFlush.result.length > 0) {
    lastUpdateId = initialFlush.result[initialFlush.result.length - 1].update_id;
  }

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

            console.log(`📬 [Telegram Message] -> Received Prompt: "${prompt}"`);

            // Check for /reset command
            if (prompt === '/reset' || prompt === '/restart') {
              hasStarted = false; // Reset the continuation flag
              accumulatedHistory = ''; // Clear accumulated history buffer
              await telegramCall('sendMessage', {
                chat_id: ALLOWED_USER_ID,
                text: '🧹 *Reset completed*: Next message will start a fresh conversation session.',
                parse_mode: 'Markdown'
              });
              continue;
            }

            // Run the prompt as a stateless execution
            await runOneOffPrompt(ALLOWED_USER_ID, prompt);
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
