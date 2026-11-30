import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Election } from '@prisma/client';
import { areResultsVisible, isVotingOpen } from './electionState';

const HOUR = 60 * 60 * 1000;
const now = new Date('2026-12-01T12:00:00Z');

function election(overrides: Partial<Election> = {}): Election {
  const at = (hours: number) => new Date(now.getTime() + hours * HOUR);
  return {
    id: 'e1',
    title: 'Pemira',
    description: null,
    registrationStart: at(-72),
    registrationEnd: at(-48),
    campaignStart: at(-48),
    campaignEnd: at(-1),
    votingStart: at(-1),
    votingEnd: at(5),
    status: 'UPCOMING',
    createdBy: 'u1',
    createdAt: at(-100),
    updatedAt: at(-100),
    ...overrides,
  };
}

test('results stay hidden while voting is still open', () => {
  assert.equal(areResultsVisible(election(), now), false);
});

test('results stay hidden before voting starts', () => {
  const e = election({ votingStart: new Date(now.getTime() + HOUR), votingEnd: new Date(now.getTime() + 5 * HOUR) });
  assert.equal(areResultsVisible(e, now), false);
});

test('results are visible once the voting window has ended', () => {
  const e = election({ votingEnd: new Date(now.getTime() - HOUR) });
  assert.equal(areResultsVisible(e, now), true);
});

test('results are visible when an admin closes or publishes early', () => {
  assert.equal(areResultsVisible(election({ status: 'CLOSED' }), now), true);
  assert.equal(areResultsVisible(election({ status: 'PUBLISHED' }), now), true);
});

test('voting is open only inside the window', () => {
  assert.equal(isVotingOpen(election(), now), true);
  assert.equal(isVotingOpen(election({ votingEnd: new Date(now.getTime() - HOUR) }), now), false);
  assert.equal(isVotingOpen(election({ votingStart: new Date(now.getTime() + HOUR) }), now), false);
});

test('closing an election stops voting even inside the window', () => {
  assert.equal(isVotingOpen(election({ status: 'CLOSED' }), now), false);
  assert.equal(isVotingOpen(election({ status: 'PUBLISHED' }), now), false);
});
