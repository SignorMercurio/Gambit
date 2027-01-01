import type { ParsedEvent } from '../lib/timeline';
import { CueText } from './CueText';

export function AskCard({
  ask,
  time,
}: {
  ask: Extract<ParsedEvent, { kind: 'ask' }>;
  time: number;
}) {
  const elapsed = time - ask.t;
  return (
    <div className="ask-card">
      <span className="ask-countdown" aria-hidden="true">
        <svg viewBox="0 0 40 40" className="ask-ring">
          <circle className="ask-ring-track" cx="20" cy="20" r="16" pathLength={100} />
          <circle
            className="ask-ring-left"
            cx="20"
            cy="20"
            r="16"
            pathLength={100}
            strokeDasharray="100 100"
            strokeDashoffset={(elapsed / ask.seconds) * 100}
          />
        </svg>
        <span className="ask-digit">{Math.ceil(ask.seconds - elapsed)}</span>
      </span>
      <CueText text={ask.text} />
    </div>
  );
}
