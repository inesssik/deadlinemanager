import { describe, expect, test } from 'bun:test';
import { stateOf } from '../../server/domain/states.js';

// AC-24: повна матриця переходів (spec §6, README). Невідомий цільовий статус — завжди false.
const MATRIX = [
  ['todo', 'todo', false],
  ['todo', 'in_progress', true],
  ['todo', 'done', false],
  ['todo', 'невідомий', false],
  ['in_progress', 'todo', true],
  ['in_progress', 'in_progress', false],
  ['in_progress', 'done', true],
  ['in_progress', 'невідомий', false],
  ['done', 'todo', false],
  ['done', 'in_progress', false],
  ['done', 'done', false],
  ['done', 'невідомий', false],
];

describe('State', () => {
  test.each(MATRIX)('AC-24: %s → %s = %p', (from, to, allowed) => {
    expect(stateOf(from).canTransitionTo(to)).toBe(allowed);
  });

  test.each(['x', '', undefined, 'TODO'])('AC-24: stateOf(%p) → undefined', (status) => {
    expect(stateOf(status)).toBeUndefined();
  });
});
