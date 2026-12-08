// Masterclass welcome email, sent as a small Kit broadcast.
//
// Kit's free plan pauses sequences, so the one-email "Masterclass Welcome"
// sequence stops sending when the account leaves the Creator plan. This job does
// its work on an hourly cron. Its state lives in two Kit tags, so it needs no
// storage of its own:
//
//   1. If anyone carries the PENDING tag, a broadcast is already out for them.
//      Once that broadcast reports `completed`, they move to WELCOMED. Until
//      then the run does nothing else, so a batch is never sent twice.
//   2. Otherwise, the new sign-ups are subscribers with the masterclass_signup
//      tag, tagged at or after START_AT, who don't have WELCOMED. They get
//      PENDING, and a broadcast goes to everyone with PENDING. The broadcast
//      copies the live sequence email, so editing M1 in Kit edits this email.
//
// Before START_AT (the Creator renewal) the sequence still sends M1 itself, so
// the job does nothing until then.
//
// The job only reads the sequence email. It never edits a form, sequence or email.

export const MARKER = 'auto: masterclass welcome (workers/kit-welcome)';
const BASE = 'https://api.kit.com/v4';
const STUCK_AFTER_MS = 6 * 60 * 60 * 1000;

export function kitClient(apiKey, fetchImpl = fetch) {
  async function call(method, path, body) {
    const res = await fetchImpl(`${BASE}${path}`, {
      method,
      headers: {
        'X-Kit-Api-Key': apiKey,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 204) return null;
    const text = await res.text();
    if (!res.ok) throw new Error(`Kit ${method} ${path} → ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  }
  return {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    del: (p) => call('DELETE', p),
  };
}

async function paged(kit, path, key) {
  const out = [];
  let after = null;
  for (;;) {
    const sep = path.includes('?') ? '&' : '?';
    const data = await kit.get(`${path}${sep}per_page=1000${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    out.push(...(data[key] || []));
    if (!data.pagination?.has_next_page) return out;
    after = data.pagination.end_cursor;
  }
}

const tagged = (kit, tagId, status = 'all') =>
  paged(kit, `/tags/${tagId}/subscribers?status=${status}`, 'subscribers');

async function ourLatestBroadcast(kit) {
  const all = await paged(kit, '/broadcasts?slim=true', 'broadcasts');
  return all
    .filter((b) => b.description === MARKER)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
}

async function welcomeEmail(kit, sequenceId) {
  const { emails } = await kit.get(`/sequences/${sequenceId}/emails?include_content=true`);
  const email = (emails || []).filter((e) => e.published).sort((a, b) => a.position - b.position)[0];
  if (!email?.content) throw new Error(`Sequence ${sequenceId} has no published email to copy`);
  return email;
}

/**
 * One run. `cfg`: signupTagId, pendingTagId, welcomedTagId, sequenceId, startAt (ISO),
 * targetTagId (optional; a test tag to send to instead of PENDING), dryRun.
 * Returns a short report; throws on anything that needs Greg.
 */
export async function run(kit, cfg, now = new Date()) {
  if (!cfg.targetTagId && now < new Date(cfg.startAt)) {
    return { action: 'idle', reason: `before START_AT ${cfg.startAt}` };
  }

  // Test mode: send the current M1 to a test tag and touch nothing else.
  if (cfg.targetTagId) {
    const email = await welcomeEmail(kit, cfg.sequenceId);
    if (cfg.dryRun) return { action: 'dry-run-test', subject: email.subject };
    const b = await sendBroadcast(kit, email, cfg.targetTagId, now, `${MARKER} [test]`);
    return { action: 'test-sent', broadcast: b.id };
  }

  const pending = await tagged(kit, cfg.pendingTagId);
  if (pending.length) {
    const b = await ourLatestBroadcast(kit);
    if (!b) throw new Error(`${pending.length} subscriber(s) tagged pending but no welcome broadcast exists`);
    const { broadcast } = await kit.get(`/broadcasts/${b.id}/stats`);
    const status = broadcast?.stats?.status;
    if (status === 'completed') {
      if (cfg.dryRun) return { action: 'dry-run-finalize', count: pending.length };
      for (const s of pending) {
        await kit.post(`/tags/${cfg.welcomedTagId}/subscribers/${s.id}`);
        await kit.del(`/tags/${cfg.pendingTagId}/subscribers/${s.id}`);
      }
      return { action: 'finalized', count: pending.length, broadcast: b.id };
    }
    if (status === 'aborted' || now - new Date(b.created_at) > STUCK_AFTER_MS) {
      throw new Error(`Welcome broadcast ${b.id} is "${status}" for ${pending.length} pending subscriber(s)`);
    }
    return { action: 'waiting', status, broadcast: b.id };
  }

  const start = new Date(cfg.startAt);
  const welcomed = new Set((await tagged(kit, cfg.welcomedTagId)).map((s) => s.id));
  const fresh = (await tagged(kit, cfg.signupTagId, 'active')).filter(
    (s) => !welcomed.has(s.id) && new Date(s.tagged_at || s.created_at) >= start,
  );
  if (!fresh.length) return { action: 'none' };

  const email = await welcomeEmail(kit, cfg.sequenceId);
  if (cfg.dryRun) return { action: 'dry-run-send', count: fresh.length, subject: email.subject };
  for (const s of fresh) await kit.post(`/tags/${cfg.pendingTagId}/subscribers/${s.id}`);
  const b = await sendBroadcast(kit, email, cfg.pendingTagId, now, MARKER);
  return { action: 'sent', count: fresh.length, broadcast: b.id };
}

async function sendBroadcast(kit, email, tagId, now, description) {
  const sendAt = new Date(now.getTime() + 2 * 60 * 1000).toISOString();
  const { broadcast } = await kit.post('/broadcasts', {
    subject: email.subject,
    preview_text: email.preview_text || '',
    content: email.content,
    description,
    public: false,
    published_at: now.toISOString(),
    send_at: sendAt,
    email_template_id: email.email_template_id,
    email_address: email.email_address,
    subscriber_filter: [{ all: [{ type: 'tag', ids: [Number(tagId)] }], any: null, none: null }],
  });
  return broadcast;
}
