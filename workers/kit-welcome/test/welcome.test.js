import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run, MARKER } from '../src/welcome.js';

const CFG = {
  signupTagId: 1, pendingTagId: 2, welcomedTagId: 3, sequenceId: 9,
  startAt: '2027-01-02T18:52:00Z', dryRun: false,
};
const LIVE = new Date('2027-01-05T12:00:00Z');

// In-memory Kit: tags → Map(subscriberId → tagged_at), broadcasts, a call log.
function fakeKit({ tags = {}, broadcasts = [], statsStatus = 'completed' } = {}) {
  const t = Object.fromEntries(Object.entries(tags).map(([k, v]) => [k, new Map(v)]));
  const log = [];
  const sub = (id, at) => ({ id, created_at: at, tagged_at: at, state: 'active' });
  return {
    log, tags: t, broadcasts,
    async get(p) {
      log.push(['GET', p]);
      let m;
      if ((m = p.match(/^\/tags\/(\d+)\/subscribers/))) {
        const tag = t[m[1]] || new Map();
        return { subscribers: [...tag].map(([id, at]) => sub(id, at)), pagination: { has_next_page: false } };
      }
      if (p.startsWith('/broadcasts?')) return { broadcasts, pagination: { has_next_page: false } };
      if ((m = p.match(/^\/broadcasts\/(\d+)\/stats/))) return { broadcast: { id: +m[1], stats: { status: statsStatus } } };
      if (p.startsWith('/sequences/9/emails')) {
        return { emails: [{ position: 0, published: true, subject: 'Your masterclass link', preview_text: 'p',
          content: '<p>hi</p>', email_template_id: 4325146, email_address: 'greg@gweinger.com' }] };
      }
      throw new Error(`unexpected GET ${p}`);
    },
    async post(p, body) {
      log.push(['POST', p, body]);
      let m;
      if ((m = p.match(/^\/tags\/(\d+)\/subscribers\/(\d+)$/))) {
        (t[m[1]] ||= new Map()).set(+m[2], LIVE.toISOString());
        return {};
      }
      if (p === '/broadcasts') {
        const b = { id: 500 + broadcasts.length, created_at: LIVE.toISOString(), description: body.description };
        broadcasts.push(b);
        return { broadcast: b };
      }
      throw new Error(`unexpected POST ${p}`);
    },
    async del(p) {
      log.push(['DELETE', p]);
      const m = p.match(/^\/tags\/(\d+)\/subscribers\/(\d+)$/);
      t[m[1]]?.delete(+m[2]);
      return null;
    },
  };
}

const writes = (kit) => kit.log.filter(([m]) => m !== 'GET');

test('does nothing before START_AT, while the sequence still sends M1', async () => {
  const kit = fakeKit({ tags: { 1: [[7, '2026-12-20T00:00:00Z']] } });
  const r = await run(kit, CFG, new Date('2026-12-20T12:00:00Z'));
  assert.equal(r.action, 'idle');
  assert.equal(kit.log.length, 0);
});

test('new sign-ups after START_AT get PENDING and one broadcast to the PENDING tag', async () => {
  const kit = fakeKit({ tags: {
    1: [[7, '2027-01-04T10:00:00Z'], [8, '2027-01-04T11:00:00Z'], [6, '2026-12-01T00:00:00Z']],
  } });
  const r = await run(kit, CFG, LIVE);
  assert.equal(r.action, 'sent');
  assert.equal(r.count, 2); // 6 signed up before START_AT and already got M1
  assert.deepEqual([...kit.tags[2].keys()].sort(), [7, 8]);
  const bc = kit.log.find(([m, p]) => m === 'POST' && p === '/broadcasts')[2];
  assert.equal(bc.public, false);
  assert.equal(bc.description, MARKER);
  assert.deepEqual(bc.subscriber_filter, [{ all: [{ type: 'tag', ids: [2] }], any: null, none: null }]);
  assert.equal(bc.email_template_id, 4325146);
});

test('already-welcomed subscribers are never sent again', async () => {
  const kit = fakeKit({ tags: { 1: [[7, '2027-01-04T10:00:00Z']], 3: [[7, '2027-01-04T12:00:00Z']] } });
  const r = await run(kit, CFG, LIVE);
  assert.equal(r.action, 'none');
  assert.equal(writes(kit).length, 0);
});

test('while a batch is pending and its broadcast is still sending, nothing new goes out', async () => {
  const kit = fakeKit({
    tags: { 1: [[9, '2027-01-05T11:00:00Z']], 2: [[7, LIVE.toISOString()]] },
    broadcasts: [{ id: 41, created_at: LIVE.toISOString(), description: MARKER }],
    statsStatus: 'sending',
  });
  const r = await run(kit, CFG, LIVE);
  assert.equal(r.action, 'waiting');
  assert.equal(writes(kit).length, 0);
});

test('a completed broadcast moves its batch from PENDING to WELCOMED', async () => {
  const kit = fakeKit({
    tags: { 2: [[7, LIVE.toISOString()], [8, LIVE.toISOString()]] },
    broadcasts: [
      { id: 40, created_at: '2027-01-03T00:00:00Z', description: MARKER },
      { id: 41, created_at: LIVE.toISOString(), description: MARKER },
      { id: 99, created_at: '2027-01-06T00:00:00Z', description: 'a newsletter' },
    ],
  });
  const r = await run(kit, CFG, LIVE);
  assert.equal(r.action, 'finalized');
  assert.equal(r.broadcast, 41);
  assert.equal(kit.tags[2].size, 0);
  assert.deepEqual([...kit.tags[3].keys()].sort(), [7, 8]);
});

test('an aborted or stuck broadcast raises so Greg gets an alert', async () => {
  const kit = fakeKit({
    tags: { 2: [[7, LIVE.toISOString()]] },
    broadcasts: [{ id: 41, created_at: LIVE.toISOString(), description: MARKER }],
    statsStatus: 'aborted',
  });
  await assert.rejects(run(kit, CFG, LIVE), /aborted/);
});

test('test mode sends only to the test tag, even before START_AT, and tags nobody', async () => {
  const kit = fakeKit({ tags: { 1: [[7, '2027-01-04T10:00:00Z']] } });
  const r = await run(kit, { ...CFG, targetTagId: 55 }, new Date('2026-12-20T12:00:00Z'));
  assert.equal(r.action, 'test-sent');
  const posts = writes(kit);
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0][2].subscriber_filter[0].all, [{ type: 'tag', ids: [55] }]);
});

test('dry run writes nothing', async () => {
  const kit = fakeKit({ tags: { 1: [[7, '2027-01-04T10:00:00Z']] } });
  const r = await run(kit, { ...CFG, dryRun: true }, LIVE);
  assert.equal(r.action, 'dry-run-send');
  assert.equal(writes(kit).length, 0);
});
