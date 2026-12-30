import type { Problem } from './measure';

/** Problems that are meant to be so. Every entry says why; nothing else is left out of the report. */
export const EXCEPTIONS: {
  kind: Problem['kind'];
  element: RegExp;
  reason: string;
}[] = [
  {
    kind: 'small to tap',
    element: /^tower-car /,
    reason:
      'the number tower: eleven plates must fit a 288 px high screen, and the Standings table says the same in full'
  }
];
