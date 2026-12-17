const { test } = require('node:test'), assert = require('node:assert/strict');
const { Store } = require('../core/store.cjs');
const { Badges } = require('../core/badges/service.cjs');
const { Showcase, settings } = require('../core/showcase.cjs');
const { selection } = require('../core/clip-selection.cjs');
const { exportBundle, importBundle } = require('../core/transfer.cjs');
const { blockedWords, blockedTitle } = require('../core/clip-title-filter.cjs');
const client = '00000000-0000-4000-8000-000000000001';

// Exercise real filtering, ranking, queues and shared settings without live Twitch calls.
function fixture(t) {
	const store = new Store(':memory:'); store.rememberAccount('123', 'owner'); store.add('friend');
	const calls = [], rows = [
		{ id: 'BlockedA', title: 'МОЙ СТРИК!', duration: 20, view_count: 300 },
		{ id: 'BlockedB', title: 'Серия 42', duration: 20, view_count: 200 },
		{ id: 'Clean', title: 'Лучший момент', duration: 20, view_count: 100 },
	];
	const badges = new Badges({ store, account: () => '123', port: 0 });
	const call = async (op, args) => {
		calls.push([op, args]);
		return op === 'showcase-profile' ? { status: 'ok', profile: { game: 'Game' } }
			: op === 'showcase-clips' ? { status: 'ok', catalogVersion: 1, clips: rows }
			: { status: 'ok' };
	};
	const options = { store, badges, account: () => ({ id: '123', login: 'owner' }), call, random: () => 0 };
	const showcase = badges.showcaseController = new Showcase(options);
	const claim = () => { badges.observe(client, badges.build, 'obs-browser', 'clip'); return badges.frame('clip', client).event; };
	t.after(() => { badges.close(); store.close(); });
	return { store, badges, showcase, rows, calls, claim, options };
}

test('defaults migrate without touching old settings; empty list remains disabled', () => {
	const old = { command: '!clip', allowed: ['mod'], clipBorderWidth: 7 };
	assert.deepEqual(settings(old).blockedTitleWords, ['стрик', 'серия']);
	assert.deepEqual(old, { command: '!clip', allowed: ['mod'], clipBorderWidth: 7 });
	assert.deepEqual(settings({ blockedTitleWords: [] }).blockedTitleWords, []);
	const first = settings(); first.blockedTitleWords.push('x');
	assert.deepEqual(settings().blockedTitleWords, ['стрик', 'серия']);
});

test('literal normalized substring matching supports Russian, phrases and regex characters', () => {
	const words = blockedWords(['  СТРИК ', 'стрик', '', 'серия', 'Ежик', '[x]', 'bad   word']);
	assert.deepEqual(words, ['стрик', 'серия', 'ежик', '[x]', 'bad word']);
	for (const title of ['Стрики!', 'СЕРИЯ №2', 'Ёжик', 'clip [x]', 'BAD\nWORD']) assert.equal(blockedTitle(title, words), true);
	for (const title of ['чистый клип', '', null]) assert.equal(blockedTitle(title, words), false);
	assert.equal(blockedTitle('СТРИК', []), false);
	assert.equal(blockedTitle('anything', blockedWords(['.*'])), false);
	for (const value of [null, 'стрик', [5], ['x'.repeat(81)], Array(101).fill('x')]) assert.throws(() => blockedWords(value));
});

test('default, all-time random, test and automatic raid exclude blocked titles', async t => {
	for (const mode of ['default', 'all', 'test', 'raid']) {
		const f = fixture(t);
		if (mode === 'test') await f.showcase.test('friend');
		else if (mode === 'raid') {
			f.showcase.save({ account: '123', config: { autoRaid: true } });
			f.showcase.raid({ broadcaster: { id: '123' }, raider: { id: '999', login: 'friend' }, viewers: 10 });
			await new Promise(setImmediate);
		} else await f.showcase.show('friend', { kind: 'command', clips: true, choice: { mode } });
		assert.equal(f.claim().clip.id, 'Clean', mode);
	}
});

test('exact title and top rank cannot bypass blacklist and never silently pick another rank', async t => {
	for (const modifier of ['[МОЙ СТРИК!]', '-top1', '-top2-30']) {
		const f = fixture(t);
		await f.showcase.show('friend', { kind: 'command', clips: true, choice: selection(modifier) });
		assert.equal(f.badges.clipQueue.length, 0);
		assert.equal(f.calls.filter(([op]) => op === 'showcase-no-clips').length, 1);
		assert.equal(f.calls.some(([op]) => op === 'showcase-clip-error'), false);
	}
	const f = fixture(t);
	await f.showcase.show('friend', { kind: 'command', clips: true, choice: selection('-top3') });
	assert.equal(f.claim().clip.id, 'Clean');
});

test('blocked recent results use all-time fallback; all-blocked pools never loop or start media', async t => {
	const f = fixture(t), original = f.showcase.call;
	f.showcase.call = async (op, args) => {
		const response = await original(op, args);
		return op === 'showcase-clips' && args.recent ? { ...response, clips: f.rows.slice(0, 2) } : response;
	};
	await f.showcase.show('friend', { kind: 'command', clips: true });
	assert.equal(f.claim().clip.id, 'Clean');
	assert.deepEqual(f.calls.filter(([op]) => op === 'showcase-clips').map(([, args]) => args.recent), [true, false]);
	f.badges.cancelShowcase(); f.rows.pop(); f.calls.length = 0;
	await f.showcase.show('friend', { kind: 'command', clips: true });
	assert.equal(f.claim(), null);
	assert.equal(f.calls.filter(([op]) => op === 'showcase-clips').length, 2);
	assert.equal(f.calls.filter(([op]) => op === 'showcase-no-clips').length, 1);
	assert.deepEqual(f.showcase.recentClips('friend'), []);
});

test('cleared defaults stay cleared across controllers; cached catalog respects new shared words', async t => {
	const f = fixture(t);
	f.showcase.save({ account: '123', config: { blockedTitleWords: [] } });
	const restarted = new Showcase(f.options);
	assert.deepEqual(restarted.config().blockedTitleWords, []);
	await f.showcase.show('friend', { kind: 'command', clips: true, choice: { mode: 'all' } });
	assert.equal(f.claim().clip.id, 'BlockedA'); f.badges.cancelShowcase();
	restarted.save({ account: '123', config: { blockedTitleWords: ['стрик', 'серия'] } });
	await f.showcase.show('friend', { kind: 'command', clips: true, choice: { mode: 'all' } });
	assert.equal(f.claim().clip.id, 'Clean');
	assert.equal(f.calls.filter(([op]) => op === 'showcase-clips').length, 1);
});

test('old editors and imports preserve existing words; new profiles import empty or custom lists', t => {
	for (const words of [[], ['спойлер']]) {
		const source = fixture(t), target = fixture(t);
		source.showcase.save({ account: '123', config: { blockedTitleWords: words } });
		source.showcase.save({ account: '123', config: { clipRadius: 32 } });
		assert.deepEqual(source.showcase.config().blockedTitleWords, words);
		const before = JSON.stringify(source.showcase.config());
		assert.throws(() => source.showcase.save({ account: '123', config: { command: '!other', blockedTitleWords: [5] } }));
		assert.equal(JSON.stringify(source.showcase.config()), before);
		const bundle = exportBundle(source.store, '123');
		importBundle(target.store, bundle, '123');
		assert.deepEqual(target.showcase.config().blockedTitleWords, words);
		target.showcase.save({ account: '123', config: { blockedTitleWords: ['свои слова'] } });
		importBundle(target.store, bundle, '123');
		assert.deepEqual(target.showcase.config().blockedTitleWords, ['свои слова']);
	}
});

test('filter changes during retrieval take effect before a clip can enter the queue', async t => {
	const f = fixture(t), original = f.showcase.call;
	f.showcase.save({ account: '123', config: { blockedTitleWords: [] } });
	f.showcase.call = async (op, args) => {
		const response = await original(op, args);
		if (op === 'showcase-clips') f.showcase.save({ account: '123', config: { blockedTitleWords: ['стрик', 'серия'] } });
		return response;
	};
	await f.showcase.show('friend', { kind: 'command', clips: true });
	assert.equal(f.claim().clip.id, 'Clean');
});

test('new settings exclude queued or playing clips, but leave the associated raid badge intact', async t => {
	const f = fixture(t);
	f.showcase.save({ account: '123', config: { blockedTitleWords: [] } });
	await f.showcase.show('friend', { kind: 'raid', clips: true });
	const active = f.claim(); assert.equal(active.clip.id, 'BlockedA');
	f.badges.playback(active, 'playing');
	await f.showcase.show('friend', { kind: 'command', clips: true });
	f.showcase.save({ account: '123', config: { blockedTitleWords: ['стрик', 'серия'] } });
	assert.equal(f.badges.clipClient(client, f.badges.build, active.id), null);
	assert.equal(f.claim(), null);
	assert.equal(f.badges.clipQueue.length, 0);
	assert.equal(f.badges.queue.length, 1);
	await assert.rejects(f.showcase.media(active), /исключено/);
});
