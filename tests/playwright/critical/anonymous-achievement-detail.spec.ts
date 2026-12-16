import { test, expect } from '@playwright/test';

import { resolveOrgHost } from '../support/domain';
import { createPrismaTestControlService } from '../support/testControlService';

// An anonymous visitor opens an achievement detail page in an org with no
// membership gating. The claims list is session-only (its API 401s without one),
// so the page must not fetch it, and must not show the resulting "Unauthorized"
// error. Instead it shows the log-in prompt. The achievement needs at least one
// claim: ClaimList only fetches when the claim count is non-zero.

test.describe.configure({ mode: 'serial' });

const svc = createPrismaTestControlService();
const { domain, origin } = resolveOrgHost(process.env.E2E_BASE_URL, 'anon-detail');

let orgId: string;
let achievementId: string;

test.beforeAll(async () => {
	({ orgId } = await svc.provisionOrg({ domain }));
	({ achievementId } = await svc.createAchievement(orgId, {
		name: 'Publicly Viewable Badge',
		claimable: true
	}));
	const { userId } = await svc.createMemberUser(orgId, { email: 'earner@example.com' });
	await svc.createClaim(orgId, { userId, achievementId });
});

test.afterAll(async () => {
	await svc.cleanupOrg(orgId);
});

test('anonymous visitor sees the log-in prompt and no claims request is made', async ({ page }) => {
	const claimRequests: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('/achievementClaims')) claimRequests.push(r.url());
	});

	await page.goto(`${origin}/achievements/${achievementId}`);
	await page.waitForLoadState('networkidle');

	await expect(page.getByText('Log in to see claims.')).toBeVisible();
	await expect(page.getByRole('alert').filter({ hasText: /unauthori[sz]ed/i })).toHaveCount(0);
	expect(claimRequests).toEqual([]);
});
