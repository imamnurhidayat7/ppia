import { Request, Response } from 'express';
import { ElectionStatus } from '@prisma/client';
import prisma from '../lib/prisma';
import { computeElectionState, areResultsVisible } from '../lib/electionState';

// GET /api/elections
export const getElections = async (req: Request, res: Response) => {
  try {
    const { status } = req.query;
    const where = status ? { status: status as ElectionStatus } : {};
    const elections = await prisma.election.findMany({
      where,
      include: { _count: { select: { candidates: true, votes: true } } },
      orderBy: { votingStart: 'desc' },
    });
    // Status stored in the DB is the "editorial" status; recompute it from the
    // phase dates so the timeboxed flow (registration → campaign → voting) is
    // reflected live even if admins never flipped the manual status.
    const computedElections = elections.map((election) => {
      const { computedStatus } = computeElectionState(election);
      return { ...election, status: computedStatus };
    });
    res.json({ elections: computedElections });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch elections' });
  }
};

// GET /api/elections/active
export const getActiveElection = async (req: Request, res: Response) => {
  try {
    const now = new Date();
    const election = await prisma.election.findFirst({
      where: {
        status: { in: ['UPCOMING', 'REGISTRATION', 'CAMPAIGN', 'VOTING'] },
        votingEnd: { gte: now },
      },
      include: {
        candidates: {
          where: { status: 'APPROVED' },
          include: { user: { select: { id: true, name: true, avatar: true, username: true, division: { select: { name: true, color: true } } } } },
          orderBy: { createdAt: 'asc' },
        },
        _count: { select: { votes: true } },
      },
      orderBy: { votingStart: 'desc' },
    });
    if (!election) return res.json({ election: null });
    const { computedStatus } = computeElectionState(election);
    res.json({ election: { ...election, status: computedStatus } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch active election' });
  }
};

// GET /api/elections/:id
export const getElectionById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params as { id: string };
    const election = await prisma.election.findUnique({
      where: { id },
      include: {
        candidates: {
          include: { user: { select: { id: true, name: true, avatar: true, username: true, division: { select: { name: true, color: true } } } } },
          orderBy: { createdAt: 'asc' },
        },
        _count: { select: { votes: true } },
      },
    });
    if (!election) return res.status(404).json({ error: 'Election not found' });
    const { computedStatus } = computeElectionState(election);
    res.json({ election: { ...election, status: computedStatus } });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch election' });
  }
};

// POST /api/elections (admin only)
export const createElection = async (req: Request, res: Response) => {
  try {
    const { title, description, registrationStart, registrationEnd, campaignStart, campaignEnd, votingStart, votingEnd } = req.body;
    const userId = (req as any).user?.userId;
    if (!title || !registrationStart || !votingEnd) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    const election = await prisma.election.create({
      data: {
        title,
        description,
        registrationStart: new Date(registrationStart),
        registrationEnd: new Date(registrationEnd || registrationStart),
        campaignStart: new Date(campaignStart || registrationStart),
        campaignEnd: new Date(campaignEnd || votingStart),
        votingStart: new Date(votingStart),
        votingEnd: new Date(votingEnd),
        createdBy: userId,
      },
    });
    res.status(201).json({ election });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to create election' });
  }
};

// PATCH /api/elections/:id (admin only)
export const updateElection = async (req: Request, res: Response) => {
  try {
    const { id } = req.params as { id: string };
    const data: any = { ...req.body };
    ['registrationStart', 'registrationEnd', 'campaignStart', 'campaignEnd', 'votingStart', 'votingEnd'].forEach((key) => {
      if (data[key]) data[key] = new Date(data[key]);
    });
    const election = await prisma.election.update({ where: { id }, data });
    res.json({ election });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to update election' });
  }
};

// DELETE /api/elections/:id (admin only)
export const deleteElection = async (req: Request, res: Response) => {
  try {
    const { id } = req.params as { id: string };
    await prisma.election.delete({ where: { id } });
    res.json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to delete election' });
  }
};

// GET /api/elections/:id/results
//
// Public, so tallies stay sealed until voting has closed. Showing a running
// count while people are still voting lets early numbers sway later voters,
// which is not acceptable for an election. Until then the approved candidates
// are still listed (the ballot is built from them) but without any counts.
export const getResults = async (req: Request, res: Response) => {
  try {
    const { id } = req.params as { id: string };
    const election = await prisma.election.findUnique({ where: { id } });
    if (!election) return res.status(404).json({ error: 'Election not found' });

    const visible = areResultsVisible(election);
    const candidates = await prisma.candidate.findMany({
      where: { electionId: id, status: 'APPROVED' },
      include: {
        user: { select: { id: true, name: true, avatar: true, username: true } },
        ...(visible ? { _count: { select: { votes: true } } } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });

    if (!visible) {
      return res.json({
        results: candidates.map((c) => ({
          id: c.id,
          name: c.user.name,
          avatar: c.user.avatar,
          username: c.user.username,
          slogan: c.slogan,
          voteCount: 0,
          percentage: 0,
        })),
        totalVotes: 0,
        resultsHidden: true,
        resultsAvailableAt: election.votingEnd,
      });
    }

    const totalVotes = await prisma.vote.count({ where: { electionId: id } });
    const results = candidates.map((c) => {
      const voteCount = (c as typeof c & { _count: { votes: number } })._count.votes;
      return {
        id: c.id,
        name: c.user.name,
        avatar: c.user.avatar,
        username: c.user.username,
        slogan: c.slogan,
        voteCount,
        percentage: totalVotes > 0 ? (voteCount / totalVotes) * 100 : 0,
      };
    });
    res.json({ results, totalVotes, resultsHidden: false });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch results' });
  }
};

// GET /api/elections/:id/voters (admin only)
//
// Who has voted (turnout), never whom they voted for. The ballot is secret,
// including from administrators, so the candidate is deliberately not selected.
export const getVoters = async (req: Request, res: Response) => {
  try {
    const { id } = req.params as { id: string };
    const votes = await prisma.vote.findMany({
      where: { electionId: id },
      select: {
        id: true,
        votedAt: true,
        voter: { select: { id: true, name: true, email: true, username: true, division: { select: { name: true } } } },
      },
      orderBy: { votedAt: 'desc' },
    });
    res.json({ votes });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Failed to fetch voters' });
  }
};
