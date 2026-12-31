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
  },
  {
    kind: 'small to tap',
    element: /^hud-drawer-toggle /,
    reason: 'known, to be sized with the new look (#388): the Standings button, 34 px high'
  },
  {
    kind: 'small to tap',
    element: /^hud-menu-toggle /,
    reason: 'known, to be sized with the new look (#388): the Menu button, 40x34 px'
  },
  {
    kind: 'small to tap',
    element: /^hud-setup /,
    reason: 'known, to be sized with the new look (#388): the Setup button, 34 px high'
  },
  {
    kind: 'small to tap',
    element: /^hud-skip /,
    reason: 'known, to be sized with the new look (#388): the Skip turn button, 34 px high'
  },
  {
    kind: 'small to tap',
    element: /^hud-select-confirm /,
    reason: 'known, to be sized with the new look (#388): the Move here button, 36 px high'
  },
  {
    kind: 'small to tap',
    element: /^hud-select-cancel /,
    reason: 'known, to be sized with the new look (#388): the Cancel button, 36 px high'
  },
  {
    kind: 'small to tap',
    element: /^summary "Race feed"/,
    reason: 'known, to be sized with the new look (#388): the Race feed heading, 41 px high'
  }
];
