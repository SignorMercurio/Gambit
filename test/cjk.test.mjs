import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './support.mjs';

const { phrases, textLang } = await load('/src/lib/cjk.ts');

test('only Chinese text is tagged zh', async () => {
  assert.equal(textLang('用 Nf3 控制 e5'), 'zh');
  assert.equal(textLang('Central control is established.'), undefined);
  assert.equal(textLang('ナイトを f3 に出す'), undefined);
});

test('break points fall between words and never inside a move', async () => {
  for (const text of [
    '白方走 e4 占据中心，黑方用 e5 回应',
    '怎样用Nf3之后的Bb5牵制黑方c6的马？\n第二行',
    '走O-O-O之后Qxh7+将杀，黑方无法应对',
  ]) {
    const parts = phrases(text);
    assert.equal(parts.join(''), text, 'the phrases are the text, unchanged');
    assert.ok(parts.length > 1, 'a Chinese line has break points');
    for (let i = 1; i < parts.length; i++) {
      assert.ok(
        !(/[!-~]$/.test(parts[i - 1]) && /^[!-~]/.test(parts[i])),
        `${parts[i - 1]}|${parts[i]} does not split a run of notation`,
      );
    }
  }
});
