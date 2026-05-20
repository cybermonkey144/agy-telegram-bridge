# 🤖 Agy Telegram Bridge: Secure Remote Agentic Shell & Hook System

Agy Telegram Bridge is a secure, interactive remote bridge and command-auditing hook system for the **Antigravity CLI** (`agy`) over Telegram. It enables you to securely interact with your local development environment, code, edit files, and run commands directly from your mobile phone.

---

## ✨ Features

1. **📱 Stateless Conversation Continuation**: Pipes your Telegram prompts to `agy --print` and natively preserves conversation history across prompts using the `--continue` context flag.
2. **🔒 Multi-Mode Security Hook**: Intercepts local command executions (`PreToolUse` for `run_command`):
   * **Audited YOLO Mode (Default)**: Automatically runs commands immediately, but logs a notification showing the exact shell command to your phone in real time.
   * **Interactive Approval Mode**: Prompts your phone with inline `[ Approve ✅ ]` and `[ Reject ❌ ]` buttons, pausing command execution until authorized.
3. **🛡️ ID Whitelisting**: Strictly restricts bot command parsing and approval callback queries to a single, whitelisted Telegram User ID to prevent unauthorized remote execution.
4. **🐚 Automatic Shell Fallback**: If the `agy` CLI binary is not present or installed in the target system's `PATH`, the bridge automatically falls back to spawning a secure `bash` shell, allowing full remote control of the server via standard shell commands.

---

## 📋 Prerequisites

* **Node.js**: Version 18.0.0 or higher (for native async `fetch` support).
* **Antigravity CLI (`agy`)** *(Optional)*: Native executable installed and accessible in the system `PATH`. If not found, the bridge automatically falls back to `bash` execution.
* **Telegram Bot**: A private bot token created via `@BotFather`.
* **Telegram User ID**: Your personal Telegram ID (obtainable from bots like `@userinfobot`).

---

## 🛠️ Step-by-Step Installation

### Step 1: Deploy Files to Target Machine

You can set up the files on another system in one of two ways:

#### Option A: Clone from Git (Recommended)
If your repository is hosted online:
```bash
git clone <repository-url> agy_zone
cd agy_zone
npm install
```

#### Option B: Manual Folder Copy
Copy the folder directly from your current machine to the target system using `scp`, `rsync`, or by transferring a zip file:
```bash
# Example copying via rsync (excluding node_modules)
rsync -avz --exclude 'node_modules' /home/clark/agy_zone/ user@target-system:/path/to/agy_zone/

# Navigate and install dependencies
cd /path/to/agy_zone
npm install
```

### Step 2: Configure the Environment Secrets
Create a `.env` file in the plugin scripts directory to securely hold your credentials:

**File Path:** `.agents/plugins/telegram-integration/.env`

```env
TELEGRAM_BOT_TOKEN=YOUR_BOT_TOKEN_HERE
ALLOWED_USER_ID=YOUR_TELEGRAM_USER_ID_HERE
YOLO_MODE=true
```

* *Set `YOLO_MODE=true` to run commands instantly and receive notifications.*
* *Set `YOLO_MODE=false` (or omit) to require interactive tapping on your phone for every command.*

---

### Step 3: Register the Global Command Hook
To register the command approval/audit hook in your Antigravity environment, create a `hooks.json` file in the CLI's configuration directory.

**File Path:** `~/.gemini/config/hooks.json` (or `~/.claude/settings.json` / target application equivalent)

```json
{
  "PreToolUse": [
    {
      "matcher": "run_command",
      "hooks": [
        {
          "type": "command",
          "command": "node /absolute/path/to/agy_zone/.agents/plugins/telegram-integration/scripts/approve_hook.js",
          "timeout": 300,
          "statusMessage": "Waiting for phone approval..."
        }
      ]
    }
  ]
}
```

> ⚠️ **Important**: Replace `/absolute/path/to/` with the actual absolute path to your cloned `agy_zone` workspace directory.

---

### Step 4: Run the Agy Telegram Bridge
Start the long-polling secure remote bridge:

```bash
node agy_bridge.js
```

#### Production Recommendation (Running in Background)
To ensure the bridge remains online continuously even after closing your terminal session, use a process manager like **PM2**:

```bash
# Install PM2 globally
npm install -g pm2

# Start the bridge service
pm2 start agy_bridge.js --name "agy-mobile-bridge"

# Ensure PM2 restarts on system reboot
pm2 startup
pm2 save
```

---

## 📱 How to Use

1. Open your Telegram chat with your bot and send `/start` (or any prompt).
2. **Chat & Code**: Ask the bot to do anything (e.g., *"Show files in this workspace"*, *"What version of Node is installed?"*, *"Write a quick Python script to fetch local weather"*).
3. **Execution Auditing**: If running in **Audited YOLO Mode**, watch your Telegram chat. The bot will send a notification showing the exact terminal command before executing it.
4. **Interactive approvals**: If `YOLO_MODE` is disabled, tap **`[ Approve ✅ ]`** on your phone to allow the terminal command to run, or **`[ Reject ❌ ]`** to block it.
5. **Context Reset**: Type `/reset` or `/restart` on Telegram to start a fresh conversation session.
