import type { ClaimEndorsement, User } from '@prisma/client';
import { error, redirect } from '@sveltejs/kit';
import type { Actions } from '@sveltejs/kit';

import { prisma } from '$lib/../prisma/client';
import * as m from '$lib/i18n/messages';
import { isAdmin } from '$lib/permissions/isAdmin';
import { activeSuspensionFor } from '$lib/server/moderation/suspension';
import {
	canEditAchievements,
	canInviteToAchievement,
	isMember,
	membershipAchievementId
} from '$lib/server/permissions';

import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
	const achievementId = params.id;

	// Check if user has permission to edit achievements
	let editAchievementCapability = false;
	if (locals.session?.user?.id) {
		editAchievementCapability = await canEditAchievements({
			user: {
				id: locals.session.user.id,
				orgRole: locals.session.user.orgRole
			},
			org: {
				id: locals.org.id,
				json: locals.org.json
			}
		});
	}
	const achievement = await prisma.achievement.findFirstOrThrow({
		where: {
			id: achievementId,
			organizationId: locals.org.id
		},
		include: {
			_count: {
				select: { achievementClaims: true }
			}
		}
	});

	// P5 moderation: a suspended achievement is hidden from non-admins (treat as removed)
	// and shown to admins with a `suspension` flag. Origin org for an org-owned
	// achievement is its own org (== locals.org here).
	const viewerIsAdmin = isAdmin(locals.session?.user);
	const suspension = await activeSuspensionFor({
		originOrgId: locals.org.id,
		targetType: 'ACHIEVEMENT',
		targetId: achievementId
	});
	if (suspension && !viewerIsAdmin) error(404, m.best_sharp_lamb_enchant());

	const relatedAchievements = await prisma.achievement.findMany({
		where: {
			id: {
				in: [achievement.claimRequiresId || 'N/A', achievement.reviewRequiresId || 'None']
			}
		}
	});

	// Get the existing claim(s) user has made for this badge,
	// or for the badge that is required to be eligible to claim this badge
	const relatedClaims = locals.session?.user?.id
		? await prisma.achievementClaim.findMany({
				where: {
					achievementId: {
						in: [achievementId, achievement.claimRequiresId || 'N/A']
					},
					userId: locals.session?.user.id
				},
				include: {
					user: true,
					_count: {
						select: { endorsements: true }
					}
				}
			})
		: [];

	let inviteCapability = false;
	if (locals.session?.user?.id) {
		inviteCapability = await canInviteToAchievement({
			user: {
				id: locals.session.user.id,
				orgRole: locals.session.user.orgRole
			},
			achievement: achievement as unknown as App.AchievementWithJson
		});
	}

	let outstandingInvites: (ClaimEndorsement & { creator: User | null })[] = [];
	if (locals.session?.user?.id && relatedClaims.length == 0) {
		outstandingInvites =
			(await prisma.claimEndorsement.findMany({
				where: {
					inviteeEmail: {
						in: locals.session.user.identifiers
							.filter((i) => i.type == 'EMAIL')
							.map((i) => i.identifier)
					},
					organizationId: locals.org.id,
					claimId: null,
					achievementId: params.id
				},
				include: {
					creator: true
				}
			})) ?? [];
	}

	// P4: gate the claims/earners list to members (+ admins) when a membership
	// achievement is configured. When unset (`!gatingActive`) the list stays open
	// to any logged-in user. Anonymous visitors never get it: the claims API it
	// fetches from requires a session, so offering it would only produce a 401.
	const gatingActive = membershipAchievementId(locals.org) !== null;
	const canViewClaimsList =
		!!locals.session?.user &&
		(!gatingActive ||
			(await isMember({
				user: {
					id: locals.session.user.id,
					orgRole: locals.session.user.orgRole
				},
				org: {
					id: locals.org.id,
					json: locals.org.json
				}
			})));

	return {
		editAchievementCapability,
		inviteCapability,
		canViewClaimsList,
		achievement,
		// P5: present only to admins (non-admins 404 above). Drives the suspended marker.
		suspension: suspension ? { tier: suspension.tier } : null,
		relatedAchievements,
		relatedClaims,
		outstandingInvites
	};
};

export const actions: Actions = {
	delete: async ({ locals, params }) => {
		if (!isAdmin(locals.session?.user)) error(403, m.lower_home_cow_view());

		// TODO: require confirmation for delete
		// TODO: ensure can't delete non-org achievement

		// Achievements that once required this achievement get their claimability reset.
		// Must run before the delete below: the self-relation FK is ON DELETE SET NULL,
		// so after deletion `claimRequiresId` would already be null and no longer match.
		const requiredAchievementReset = prisma.achievement.updateMany({
			where: {
				claimRequiresId: params.id
			},
			data: {
				claimRequiresId: null,
				claimable: false
			}
		});

		const credentialsDelete = prisma.achievementCredential.deleteMany({
			where: {
				achievementId: params.id
			}
		});

		const achievementClaimsDelete = prisma.achievementClaim.deleteMany({
			where: {
				achievementId: params.id
			}
		});

		const claimEndorsementDelete = prisma.claimEndorsement.deleteMany({
			where: {
				achievementId: params.id
			}
		});

		const achievementDelete = prisma.achievement.deleteMany({
			where: {
				id: params.id
			}
		});

		// Clean up organization permissions that reference this achievement
		let orgPermissionCleanup = undefined;
		// Check if the org's permissions point to this achievement
		if (
			locals.org?.json?.permissions?.editAchievementCapability?.requiresAchievement === params.id
		) {
			const newJson = JSON.parse(JSON.stringify(locals.org.json)) as App.OrganizationConfig;
			if (newJson.permissions && newJson.permissions.editAchievementCapability) {
				newJson.permissions.editAchievementCapability.requiresAchievement = null;
			}
			orgPermissionCleanup = prisma.organization.update({
				where: { id: locals.org.id },
				data: { json: newJson }
			});
		}

		await prisma.$transaction([
			requiredAchievementReset,
			credentialsDelete,
			achievementClaimsDelete,
			claimEndorsementDelete,
			achievementDelete,
			...(orgPermissionCleanup ? [orgPermissionCleanup] : [])
		]);

		redirect(303, '/achievements');
	}
};
