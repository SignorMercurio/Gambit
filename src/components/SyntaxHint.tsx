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

function SyntaxHint() {
  const roving = useRovingTabIndex<HTMLDivElement>('button.syntax-token');
  return (
    <div className="syntax-hint">
      <div
        ref={roving.ref}
        className="syntax-chips"
        role="toolbar"
        aria-label="Script syntax"
        onFocus={roving.onFocus}
        onKeyDown={roving.onKeyDown}
      >
        <span className="syntax-time">[mm:ss.s]</span>
        {TOKEN_GROUPS.map((group) => (
          <span key={group[0].name} className="syntax-group">
            {group.map((t) => (
              <button
                type="button"
                key={t.name}
                className="syntax-token"
                data-detail={t.detail}
                aria-description={t.detail}
              >
                {t.name}
              </button>
            ))}
          </span>
        ))}
      </div>
    </div>
  );
}

export const SYNTAX_HINT = <SyntaxHint />;
