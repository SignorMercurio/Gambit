import { Fragment, useState } from 'react';
import { COMMANDS, SYNTAX_GROUPS, type CommandEntry } from '../lib/commands';
import { useRovingTabIndex } from './useRovingTabIndex';

// The Text view's syntax line, grouped by SYNTAX_GROUPS. Its own module so
// test/commands.test.mjs can assert the rendered text (rendering `group[0]`
// would silently drop `ml` and `reveal`).
//
// Every group is one nowrap span: a pair must not orphan its second half, and
// `f3->e5` would otherwise break after the hyphen.
//
// Each name is a button that explains itself from its catalogue entry, the
// same prose the insert menu shows: `title` gives the tooltip and the
// accessible description, and hovering, focusing or tapping a name writes that
// text into a detail reserved under the hint (two lines; more on phones), so nothing shifts when
// it changes. One Tab stop; ←/→ walk the names.

type HintToken = { name: string; detail: string };

// The written form leads (the token itself when the entry has no example), then
// the prose, then the long alias the parser also accepts.
function detailOf(c: CommandEntry): string {
  const alias = c.words?.find((w) => w !== c.token);
  return `${c.syntax ?? c.token} — ${c.hint}${alias ? ` Alias: ${alias}.` : ''}`;
}

// Groups hold printed names; a name is its entry's token, or its `syntax` for
// the arrow, whose token alone reads as punctuation.
const TOKEN_GROUPS: readonly (readonly HintToken[])[] = SYNTAX_GROUPS.map((group) =>
  group.map((name) => {
    const entry = COMMANDS.find((c) => c.token === name || c.syntax === name);
    if (!entry) throw new Error(`no catalogue entry prints as ${name}`);
    return { name, detail: detailOf(entry) };
  }),
);

const IDLE_DETAIL = 'Hover a command, or Tab here and use ←/→, to see what it does.';

function SyntaxHint() {
  const [active, setActive] = useState<HintToken | null>(null);
  const roving = useRovingTabIndex<HTMLParagraphElement>('button.syntax-token');
  return (
    <div className="syntax-hint">
      <p
        ref={roving.ref}
        className="panel-hint"
        role="toolbar"
        aria-label="Script syntax"
        onFocus={roving.onFocus}
        onKeyDown={roving.onKeyDown}
      >
        [mm:ss.s]{' '}
        {TOKEN_GROUPS.map((group, i) => (
          <Fragment key={group[0].name}>
            {i > 0 && ' · '}
            <span className="nowrap">
              {group.map((t, j) => (
                <Fragment key={t.name}>
                  {j > 0 && ' / '}
                  <button
                    type="button"
                    className="syntax-token"
                    title={t.detail}
                    data-active={t === active || undefined}
                    onFocus={() => setActive(t)}
                    onPointerEnter={() => setActive(t)}
                    onClick={() => setActive(t)}
                  >
                    {t.name}
                  </button>
                </Fragment>
              ))}
            </span>
          </Fragment>
        ))}
      </p>
      {/* Hidden from assistive tech: each button's `title` already carries
          this text as its description. */}
      <p className="panel-hint syntax-detail" aria-hidden="true">
        {active ? active.detail : IDLE_DETAIL}
      </p>
    </div>
  );
}

export const SYNTAX_HINT = <SyntaxHint />;
