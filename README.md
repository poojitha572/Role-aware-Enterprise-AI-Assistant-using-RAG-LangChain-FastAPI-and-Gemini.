# Company AI Assistant — Role-Aware RAG

A local-first enterprise knowledge assistant with Node.js authentication and authorization, a Python/FastAPI retrieval service, ChromaDB, local Hugging Face sentence-transformer embeddings, and Google Gemini answer generation.

## Quick start (Windows)

Requirements:
- Node.js 22.5 or newer
- Python 3.11 or 3.12
- Windows 10/11

1. Extract the ZIP.
2. Double-click `setup.bat` (or run `setup.ps1` from PowerShell). This creates `.venv` and installs Python dependencies.
3. Double-click `start.bat` (or run `npm start`).
4. Open **http://localhost:3001**.
5. Create an account, then paste your own Google Gemini API key into the first-time Gemini setup screen.
6. Create a workspace (sample documents are available) and start asking questions.

The application has no Node package dependencies to install. On macOS/Linux, create a Python 3.11/3.12 virtual environment, install `requirements.txt`, then run `npm start`.

## Gemini API key setup and privacy

Each local installation must provide its own Google Gemini API key. On first use after signing in, the application displays a password-style setup screen. The key is saved locally to `DATA_DIR/settings.json` (default: `./data/settings.json`) with restrictive file permissions where supported. The frontend receives only a configured/not-configured status; it never receives the secret. The key is sent from Node.js to the private loopback FastAPI process in a request header and is not written to application logs.

To change the key later, open **AI Settings** in the app. Removing a locally saved key returns to setup unless the optional environment-based `.env` key is configured.

You do not need to create a `.env` file. `.env` remains supported for existing installations: copy `.env.example` to `.env` only if you intentionally want to use environment-based configuration. The in-app key takes precedence over the `.env` key. Never commit `.env` or `data/settings.json`.

Get a key from the [Google AI Studio](https://aistudio.google.com/apikey). Google AI Studio may offer a free tier for supported models, but eligibility is not guaranteed for every account or project. Limits and availability can change; check your project status and current model limits in Google AI Studio before relying on free access.

## How the architecture works

- **Node.js** owns accounts, sessions, workspaces, roles, document permissions, chat history and audit logs.
- For each question, Node authenticates the employee and filters the workspace documents using the existing RBAC rules. Only those authorized document records are sent to Python.
- **FastAPI** accepts requests only from the Node process using a random per-launch bearer token. It does not query the application database or independently select documents.
- **ChromaDB** stores local persistent vectors in a workspace-specific collection under `data/chroma/`.
- The bundled `all-MiniLM-L6-v2` sentence-transformer model (Hugging Face model files, ONNX runtime) creates embeddings locally. Text is split into overlapping token chunks.
- Python retrieves only IDs included in the authorized document payload, then passes relevant excerpts to **Google Gemini**.
- Gemini is instructed to answer only from supplied context and identify sources. If no relevant authorized documents are retrieved, the service returns a clear not-found response without calling Gemini.
- If no API key is configured, the app explicitly labels its local retrieval response as a **fallback**, not a Gemini-generated answer. Invalid keys and provider outages return clear errors rather than silently switching modes.

## Data and backup

The default `data/` directory contains `app.db`, local settings, and ChromaDB persistence. Treat it as confidential company data and back it up securely. Do not upload it to GitHub. To rebuild vector indexes, stop the app and remove `data/chroma/`; keep `data/app.db` and `data/settings.json`.

Set `DATA_DIR` in the environment or optional `.env` to move local data storage. `PORT` defaults to 3001. `GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`. `SECURE_COOKIES=true` should be used when serving over HTTPS.

## GitHub readiness

The `.gitignore` excludes `.env`, `data/` (including API-key settings and ChromaDB), databases, Python environments, caches and logs. `.env.example` contains placeholders only. Review your repository before publishing and do not include real documents or customer information.

## Existing functionality

The existing authentication, workspace membership, Employee/Manager/Executive/Admin roles, document access levels, test-persona preview, document management, chat history and audit logs are retained. Node remains the authority for tenant and document authorization.

## Testing

Run:

```powershell
npm test
```

This performs Node syntax and Python compilation checks. Run the existing offline end-to-end smoke test with:

```powershell
.\.venv\Scripts\python.exe smoke_test.py
```

The smoke test requires installed dependencies and a working local Python environment. A live Gemini response cannot be verified without a valid Google Gemini API key and network access. The bundled model is local; no Hugging Face download is required at runtime.

## Notes before production deployment

This project is designed for a single local installation/demo. This build binds to loopback by default and is intended for local use on one computer; do not expose it directly to the internet. The in-app API-key management endpoints intentionally require loopback access and an authenticated session.
