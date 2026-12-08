import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { cssRules } from './css.mjs';
import { load } from './support.mjs';

const { parseScript } = await load('/src/lib/timeline.ts');
const { planLineInsert } = await load('/src/lib/scriptEdit.ts');
const {
  AUTHORED_ELSEWHERE_COMMANDS,
  COMMANDS,
  INSERTABLE_COMMANDS,
  SYNTAX_GROUPS,
} = await load('/src/lib/commands.ts');
const { SYNTAX_HINT } = await load('/src/components/SyntaxHint.tsx');
const { markerColors, markerForms, markerLanes } = await load('/src/lib/tokens.ts');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" };
const decodeEntities = (html) =>
  html.replace(/&(amp|lt|gt|quot|#x27);/g, (_, name) => ENTITIES[name]);

test('every parser kind is in the catalogue', async () => {
  const parserKinds = new Set(Object.keys(markerColors).filter((k) => k !== 'err'));
  const cataloguedKinds = new Set(COMMANDS.map((c) => c.kind));
  assert.deepEqual(
    [...cataloguedKinds].sort(),
    [...parserKinds].sort(),
    'every parser event kind is listed in the insert menu catalogue',
  );
});

test('each one-click command inserts a line of its own kind', async () => {
  for (const c of INSERTABLE_COMMANDS) {
    const plan = planLineInsert([], '', 1, c.token);
    assert.equal(plan.kind, 'edit', `${c.token} plans an edit into an empty script`);
    const events = parseScript(plan.text);
    assert.equal(events.length, 1, `${c.token} inserts exactly one event`);
    assert.equal(events[0].kind, c.kind, `${c.token} parses as the kind it advertises`);
  }
});

test('insertable and authored-elsewhere commands partition the catalogue', async () => {
  assert.equal(INSERTABLE_COMMANDS.length, 8);
  assert.deepEqual(
    AUTHORED_ELSEWHERE_COMMANDS.map((c) => c.kind).sort(),
    ['arrow', 'ask', 'fen', 'highlight', 'move'],
    'only the kinds with another authoring path opt out of one-click insert',
  );
  assert.equal(
    AUTHORED_ELSEWHERE_COMMANDS.length + INSERTABLE_COMMANDS.length,
    COMMANDS.length,
    'the two menu sections partition the catalogue — no command is unreachable',
  );
  for (const c of AUTHORED_ELSEWHERE_COMMANDS) {
    assert.ok(c.via, `${c.token} tells the user where it is authored instead`);
  }
});

test('the syntax hint names every kind exactly once', async () => {
  const line = renderToStaticMarkup(SYNTAX_HINT).match(/<p class="panel-hint"[^>]*>([\s\S]*?)<\/p>/);
  assert.ok(line, 'the hint renders its syntax line');
  const hint = decodeEntities(line[1].replace(/<[^>]*>/g, ''));
  for (const c of COMMANDS) {
    const name = c.token === '->' ? c.syntax : c.token;
    assert.ok(name, `${c.kind} has a name to print`);
    assert.equal(
      hint.split(name).length - 1,
      1,
      `the syntax line names ${c.kind} exactly once, as \`${name}\``,
    );
  }
  assert.doesNotMatch(hint, /(?<![\w>])->(?![\w])/, 'the arrow is shown as a move, not as bare punctuation');
  assert.ok(hint.startsWith('[mm:ss.s] '), 'the line leads with the timestamp shape');
  assert.deepEqual(
    hint.slice('[mm:ss.s] '.length).split(' · '),
    SYNTAX_GROUPS.map((g) => g.join(' / ')),
    'every group renders, joined as a pair or standing alone',
  );
});

test('every name in the syntax hint explains itself from the catalogue', async () => {
  const titles = [...renderToStaticMarkup(SYNTAX_HINT).matchAll(/<button[^>]*\btitle="([^"]*)"/g)]
    .map((m) => decodeEntities(m[1]));
  assert.equal(titles.length, COMMANDS.length, 'one explained name per catalogued command');
  for (const c of COMMANDS) {
    assert.equal(
      titles.filter((t) => t.includes(c.hint)).length,
      1,
      `${c.kind}'s name carries its catalogue prose`,
    );
  }
});

test('a pair names a real opener and stays adjacent to it', async () => {
  const tokens_ = COMMANDS.map((c) => c.token);
  for (const c of COMMANDS) {
    if (c.closes == null) continue;
    assert.equal(
      tokens_[tokens_.indexOf(c.token) - 1],
      c.closes,
      `${c.token} sits directly after the ${c.closes} it closes, and that token exists`,
    );
  }
  assert.deepEqual(
    SYNTAX_GROUPS.filter((g) => g.length > 1),
    [['br', 'ml'], ['mind', 'reveal']],
    'the two paired kinds group, and nothing else does',
  );
});

test('two kinds that share a color differ in form', async () => {
  const RESET_FAMILY = new Set(['reset', 'start', 'fen', 'err']);
  const sharedColor = new Map();
  for (const [kind, color] of Object.entries(markerColors)) {
    const peers = sharedColor.get(color) ?? [];
    peers.push(kind);
    sharedColor.set(color, peers);
  }
  const paired = (a, b) =>
    COMMANDS.some((c) => c.closes && COMMANDS.some((other) =>
      other.token === c.closes &&
      ((c.kind === a && other.kind === b) || (c.kind === b && other.kind === a)))) ||
    (RESET_FAMILY.has(a) && RESET_FAMILY.has(b));
  assert.equal(paired('clear', 'reveal'), false, 'a closer does not pair with unrelated commands');
  assert.equal(paired('mind', 'reveal'), true);
  for (const peers of sharedColor.values()) {
    const forms = peers.map((k) => markerForms[k]);
    for (const kind of peers) {
      assert.ok(markerForms[kind], `${kind} declares a pin form`);
    }
    for (let i = 0; i < peers.length; i += 1) {
      for (let j = i + 1; j < peers.length; j += 1) {
        if (paired(peers[i], peers[j])) continue;
        assert.notEqual(
          forms[i],
          forms[j],
          `${peers[i]} and ${peers[j]} share a marker color, so they must not share a pin form`,
        );
      }
    }
  }
});

test('every marker form has a stylesheet rule', async () => {
  for (const form of new Set(Object.values(markerForms))) {
    if (form === 'bar') continue;
    assert.ok(
      cssRules(`.marker[data-form='${form}']`).length > 0,
      `the stylesheet draws the '${form}' pin form`,
    );
  }
});

test('every marker kind has a lane, and every lane a stylesheet rule', async () => {
  assert.deepEqual(
    Object.keys(markerLanes).sort(),
    Object.keys(markerColors).sort(),
    'pin lanes and marker colors cover the same kinds',
  );
  for (const kind of ['move', 'branch', 'mainline', 'reset', 'start', 'fen', 'replay', 'err']) {
    assert.equal(markerLanes[kind], 'lower', `${kind} pins in the lower lane`);
  }
  for (const lane of new Set(Object.values(markerLanes))) {
    assert.ok(
      cssRules(`.marker[data-lane='${lane}']`).length > 0,
      `the stylesheet places the '${lane}' pin lane`,
    );
  }
});

test('every catalogued word selects its own command, never SAN', async () => {
  for (const { kind, token, words = [] } of COMMANDS) {
    if (words.length) assert.equal(words[0], token, 'the canonical token leads its words');
    for (const word of words) {
      const [event] = parseScript(`[1] ${word.toUpperCase()}`);
      assert.ok(event.kind === kind || 'error' in event, `${word} is read as ${kind}`);
    }
  }
  assert.deepEqual(
    COMMANDS.filter((c) => !c.words).map((c) => c.kind),
    ['move', 'arrow'],
    'only SAN and arrows are recognised by shape rather than by word',
  );
});
