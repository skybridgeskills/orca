import { beforeEach, describe, expect, it, vi } from 'vitest';

// Regression coverage for `canViewClaimsList`: the page renders <ClaimList>, which
// fetches the session-only claims API, whenever this flag is true. An anonymous
// visitor must never get it, or the API's 401 surfaces as an error banner.
// Only the IO boundaries (prisma, permissions, moderation) are mocked.

const mockIsMember = vi.hoisted(() => vi.fn());
const mockMembershipAchievementId = vi.hoisted(() => vi.fn());

vi.mock('../../../prisma/client', () => ({
	prisma: {
		achievement: {
			findFirstOrThrow: vi.fn(async () => ({
				id: 'ach-1',
				claimRequiresId: null,
				reviewRequiresId: null,
				_count: { achievementClaims: 3 }
			})),
			findMany: vi.fn(async () => [])
		},
		achievementClaim: { findMany: vi.fn(async () => []) },
		claimEndorsement: { findMany: vi.fn(async () => []) }
	}
}));

vi.mock('$lib/server/permissions', () => ({
	canEditAchievements: vi.fn(async () => false),
	canInviteToAchievement: vi.fn(async () => false),
	isMember: mockIsMember,
	membershipAchievementId: mockMembershipAchievementId
}));

vi.mock('$lib/server/moderation/suspension', () => ({
	activeSuspensionFor: vi.fn(async () => null)
}));

import { load } from './+page.server';

const signedIn = {
	user: { id: 'u1', orgRole: 'GENERAL', identifiers: [] }
};

async function canViewClaimsList(session: typeof signedIn | null) {
	const result = await load({
		params: { id: 'ach-1' },
		locals: { org: { id: 'org-1', json: {} }, session }
	} as unknown as Parameters<typeof load>[0]);
	return (result as { canViewClaimsList: boolean }).canViewClaimsList;
}

describe('achievements/[id] load: canViewClaimsList', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe('without membership gating', () => {
		beforeEach(() => {
			mockMembershipAchievementId.mockReturnValue(null);
		});

		it('is false for an anonymous visitor', async () => {
			expect(await canViewClaimsList(null)).toBe(false);
			expect(mockIsMember).not.toHaveBeenCalled();
		});

		it('is true for any signed-in user', async () => {
			expect(await canViewClaimsList(signedIn)).toBe(true);
			expect(mockIsMember).not.toHaveBeenCalled();
		});
	});

	describe('with membership gating', () => {
		beforeEach(() => {
			mockMembershipAchievementId.mockReturnValue('membership-ach');
		});

		it('is false for an anonymous visitor', async () => {
			expect(await canViewClaimsList(null)).toBe(false);
			expect(mockIsMember).not.toHaveBeenCalled();
		});

		it('is false for a signed-in non-member', async () => {
			mockIsMember.mockResolvedValue(false);
			expect(await canViewClaimsList(signedIn)).toBe(false);
		});

		it('is true for a signed-in member', async () => {
			mockIsMember.mockResolvedValue(true);
			expect(await canViewClaimsList(signedIn)).toBe(true);
		});
	});
});
