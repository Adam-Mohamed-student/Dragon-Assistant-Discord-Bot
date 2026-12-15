// utils/transcriptServer.js
// Publishes ticket transcripts to a website so they open with a link (like Ticket Tool).
// Two modes, chosen from .env:
//
// 1. Cloudflare Worker (works on hosts without public ports, e.g. Daki free tier)
//      TRANSCRIPT_WORKER_URL  e.g. https://transcripts.yourname.workers.dev
//      TRANSCRIPT_WORKER_KEY  the same secret as UPLOAD_KEY in the worker
//    The worker code and setup steps are in transcript-worker/.
//
// 2. Built-in web server (needs a public port from your host)
//      TRANSCRIPT_URL   public base address, e.g. http://203.0.113.10:25565
//      TRANSCRIPT_PORT  port to listen on (falls back to SERVER_PORT / PORT, then 8080)
//
// Optional: TRANSCRIPT_RETENTION_DAYS deletes transcripts older than this many days.
// Each transcript gets a random, unguessable ID, so only people who have the link can view it.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '../data/transcripts');
const ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPLOAD_TIMEOUT_MS = 20000;

let server = null;
let localEnabled = false;

function trimUrl(value) {
    return (value || '').trim().replace(/\/+$/, '');
}

function workerUrl() { return trimUrl(process.env.TRANSCRIPT_WORKER_URL); }
function workerKey() { return (process.env.TRANSCRIPT_WORKER_KEY || '').trim(); }
function localUrl() { return trimUrl(process.env.TRANSCRIPT_URL); }
function retentionDays() { return Number(process.env.TRANSCRIPT_RETENTION_DAYS) || 0; }

function mode() {
    if (workerUrl() && workerKey()) return 'worker';
    if (localUrl()) return 'local';
    return 'off';
}

function newId() {
    return crypto.randomBytes(18).toString('base64url');
}

/** Publish a transcript and return its public URL, or null when no website is configured or the upload fails. */
async function publishTranscript(html) {
    const current = mode();
    const id = newId();

    if (current === 'worker') {
        try {
            const headers = { 'Authorization': `Bearer ${workerKey()}`, 'Content-Type': 'text/html; charset=utf-8' };
            if (retentionDays()) headers['X-Expire-Days'] = String(retentionDays());
            const response = await fetch(`${workerUrl()}/transcripts/${id}`, {
                method: 'PUT',
                headers,
                body: html,
                signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS)
            });
            if (!response.ok) {
                const hint = response.status === 401 ? ' (TRANSCRIPT_WORKER_KEY does not match the worker UPLOAD_KEY)' : '';
                console.error(`[transcripts] Upload failed with HTTP ${response.status}${hint}.`);
                return null;
            }
            return `${workerUrl()}/transcripts/${id}`;
        } catch (error) {
            console.error('[transcripts] Upload failed:', error.message);
            return null;
        }
    }

    if (current === 'local' && localEnabled) {
        try {
            fs.writeFileSync(path.join(DIR, `${id}.html`), html);
            return `${localUrl()}/transcripts/${id}`;
        } catch (error) {
            console.error('[transcripts] Could not save transcript:', error.message);
        }
    }
    return null;
}

// ---------- Built-in web server (mode 2) ----------

function send(res, status, body, type = 'text/plain; charset=utf-8') {
    res.writeHead(status, {
        'Content-Type': type,
        'Cache-Control': 'private, max-age=3600',
        'X-Robots-Tag': 'noindex, nofollow',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer'
    });
    res.end(res.req.method === 'HEAD' ? undefined : body);
}

function handleRequest(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/') return send(res, 200, 'Transcript server is running.');

    const match = pathname.match(/^\/transcripts\/([^/]+)$/);
    if (!match || !ID_PATTERN.test(match[1])) return send(res, 404, 'Transcript not found.');

    fs.readFile(path.join(DIR, `${match[1]}.html`), (error, html) => {
        if (error) return send(res, 404, 'Transcript not found. It may have expired.');
        send(res, 200, html, 'text/html; charset=utf-8');
    });
}

function cleanup() {
    const days = retentionDays();
    if (!days) return;

    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    let removed = 0;
    for (const file of fs.readdirSync(DIR)) {
        const filePath = path.join(DIR, file);
        try {
            if (fs.statSync(filePath).mtimeMs < cutoff) {
                fs.unlinkSync(filePath);
                removed++;
            }
        } catch { /* file vanished, ignore */ }
    }
    if (removed) console.log(`[transcripts] Removed ${removed} transcript(s) older than ${days} days.`);
}

function init() {
    const current = mode();
    if (current === 'worker') {
        console.log(`[transcripts] Publishing transcripts to ${workerUrl()}`);
        return;
    }
    if (current === 'off') {
        console.log('[transcripts] No transcript website configured; transcripts are attached as files only.');
        return;
    }
    if (server) return;

    fs.mkdirSync(DIR, { recursive: true });
    const port = Number(process.env.TRANSCRIPT_PORT || process.env.SERVER_PORT || process.env.PORT || 8080);

    server = http.createServer(handleRequest);
    server.on('error', error => {
        localEnabled = false;
        console.error(`[transcripts] Web server failed on port ${port}: ${error.message}. Transcript links are disabled.`);
    });
    server.listen(port, '0.0.0.0', () => {
        localEnabled = true;
        console.log(`[transcripts] Web server listening on port ${port}, public address ${localUrl()}`);
    });

    cleanup();
    setInterval(cleanup, CLEANUP_INTERVAL_MS).unref();
}

module.exports = { init, publishTranscript, mode };
