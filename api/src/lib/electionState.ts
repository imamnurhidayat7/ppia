import { Election, ElectionStatus } from '@prisma/client';

export interface ElectionWithComputed {
  election: Election;
  computedStatus: ElectionStatus;
  isRegistrationOpen: boolean;
  isCampaignActive: boolean;
  isVotingOpen: boolean;
  msUntilNextPhase: number | null;
}

export function computeElectionState(election: Election): ElectionWithComputed {
  const now = new Date();
  const regStart = new Date(election.registrationStart);
  const regEnd = new Date(election.registrationEnd);
  const campStart = new Date(election.campaignStart);
  const campEnd = new Date(election.campaignEnd);
  const voteStart = new Date(election.votingStart);
  const voteEnd = new Date(election.votingEnd);

  // Manual status (CLOSED or PUBLISHED) takes precedence
  let computedStatus: ElectionStatus = election.status;
  if (election.status === 'UPCOMING') {
    if (now >= voteStart && now < voteEnd) computedStatus = 'VOTING';
    else if (now >= campStart && now < campEnd) computedStatus = 'CAMPAIGN';
    else if (now >= regStart && now < regEnd) computedStatus = 'REGISTRATION';
    else if (now >= voteEnd) computedStatus = 'CLOSED';
  }

  const isRegistrationOpen = now >= regStart && now < regEnd;
  const isCampaignActive = now >= campStart && now < campEnd;
  const isVotingOpen = now >= voteStart && now < voteEnd;

  let msUntilNextPhase: number | null = null;
  if (isRegistrationOpen) msUntilNextPhase = campStart.getTime() - now.getTime();
  else if (isCampaignActive) msUntilNextPhase = voteStart.getTime() - now.getTime();
  else if (isVotingOpen) msUntilNextPhase = voteEnd.getTime() - now.getTime();

  return {
    election,
    computedStatus,
    isRegistrationOpen,
    isCampaignActive,
    isVotingOpen,
    msUntilNextPhase,
  };
}

/** Statuses an admin sets to end an election early or to announce its result. */
const FINISHED_STATUSES: ElectionStatus[] = ['CLOSED', 'PUBLISHED'];

/** True once the election is over, by its end date or by an admin closing it. */
export function isElectionFinished(election: Election, now: Date = new Date()): boolean {
  return FINISHED_STATUSES.includes(election.status) || now >= new Date(election.votingEnd);
}

/**
 * Vote tallies are only revealed once voting is over. Before that, the results
 * endpoint lists candidates without counts.
 */
export function areResultsVisible(election: Election, now: Date = new Date()): boolean {
  return isElectionFinished(election, now);
}

/** Voting is open inside the voting window, unless an admin has closed the election. */
export function isVotingOpen(election: Election, now: Date = new Date()): boolean {
  if (FINISHED_STATUSES.includes(election.status)) return false;
  return now >= new Date(election.votingStart) && now < new Date(election.votingEnd);
}
