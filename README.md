# NexMeet — Real-Time Video Conferencing & Collaboration Platform

A full-stack, real-time video conferencing and collaboration web application built with **Django**, **Django Channels (ASGI / Daphne)**, **WebRTC**, **Vanilla JavaScript**, **PostgreSQL**, and **Redis**.

## Features

- **Authentication & Profiles:** Registration, login (username or email), Django PBKDF2 password hashing, CSRF protection, profile picture upload, and authenticated-only meeting rooms.
- **Multi-User Video & Audio:** WebRTC mesh peer connections (`getUserMedia`, `RTCPeerConnection`), microphone/camera toggles, live camera switching, and real-time participant status indicators.
- **Screen Sharing:** Share entire screen, application window, or browser tab via `getDisplayMedia`, with automatic layout restoration when sharing stops.
- **Real-Time Chat:** Instant WebSocket messaging with sender names, timestamps, and persistent per-meeting history.
- **Secure File Sharing:** File upload with extension and size validation (10 MB limit), real-time broadcast to participants, and authorized-only downloads.
- **Collaborative Whiteboard:** Synchronized drawing (mouse & touch), text notes, color picker, brush size, eraser, clear board, and PNG export.
- **Meeting Management:** Unique meeting IDs, invite link copying, live meeting timer, host participant removal, end-meeting-for-all, and meeting history.

## Local Development Setup

```bash
# 1. Create and activate virtual environment
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS/Linux:
source .venv/bin/activate

# 2. Install dependencies
pip install -r requirements.txt

# 3. Configure environment variables (optional for local SQLite + InMemoryChannelLayer)
cp .env.example .env

# 4. Run database migrations
python manage.py migrate

# 5. Start the ASGI development server (Daphne via Django runserver)
python manage.py runserver
```

Visit `http://127.0.0.1:8000/`.

## Environment Variables

| Variable | Required in Prod | Description |
|---|---|---|
| `SECRET_KEY` | Yes | Django cryptographic secret key |
| `DEBUG` | Yes (`False`) | Disable debug mode in production |
| `ALLOWED_HOSTS` | Auto on Render | Comma-separated allowed hostnames |
| `CSRF_TRUSTED_ORIGINS` | Auto on Render | Comma-separated HTTPS origins |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `REDIS_URL` | Yes | Redis connection string for Django Channels |
| `STUN_SERVERS` | Optional | Comma-separated STUN URLs |
| `TURN_SERVER_URL` | Recommended | TURN relay URL (e.g. Metered / Twilio / coturn) for strict NATs |
| `TURN_USERNAME` | If TURN set | TURN username |
| `TURN_CREDENTIAL` | If TURN set | TURN credential |

> **Note on Security:** Standard WebRTC encrypts media in transit using DTLS-SRTP between peers. Because this app uses a peer-to-peer mesh (and optional TURN relay), it does not claim custom end-to-end encryption beyond standard WebRTC transport security.

## Deploying to GitHub & Render

1. **Push to GitHub:**
   ```bash
   git init
   git add .
   git commit -m "Initial commit: NexMeet real-time video conferencing platform"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
2. **Deploy on Render:**
   - In the Render Dashboard, click **New +** → **Blueprint** and connect your GitHub repository.
   - Render will automatically detect `render.yaml` and provision the `nexmeet-web` (Daphne ASGI) service, `nexmeet-db` (PostgreSQL), and `nexmeet-redis` (Key Value / Redis).
   - Optionally add `TURN_SERVER_URL`, `TURN_USERNAME`, and `TURN_CREDENTIAL` in the Render web service environment variables for users behind symmetric NATs or corporate firewalls.
