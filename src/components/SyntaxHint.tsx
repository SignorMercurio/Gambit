import { Fragment, useState } from 'react';
import { COMMANDS, SYNTAX_GROUPS, type CommandEntry } from '../lib/commands';
import { useRovingTabIndex } from './useRovingTabIndex';

type HintToken = { name: string; detail: string };

function detailOf(c: CommandEntry): string {
  const alias = c.words?.find((w) => w !== c.token);
  return `${c.syntax ?? c.token} — ${c.hint}${alias ? ` Alias: ${alias}.` : ''}`;
}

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
      <p className="panel-hint syntax-detail" aria-hidden="true">
        {active ? active.detail : IDLE_DETAIL}
      </p>
    </div>
  );
}

export const SYNTAX_HINT = <SyntaxHint />;
