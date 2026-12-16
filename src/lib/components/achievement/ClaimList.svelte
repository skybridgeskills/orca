<script lang="ts">
	import type { AchievementClaim, ClaimEndorsement, User } from '@prisma/client';
	import { getContext, onMount } from 'svelte';
	import { FaSolidTrash } from 'svelte-icons-pack/fa';

	import Button from '$lib/components/Button.svelte';
	import IconButton from '$lib/components/IconButton.svelte';
	import LoadingSpinner from '$lib/components/LoadingSpinner.svelte';
	import Modal from '$lib/components/Modal.svelte';
	import Pagination from '$lib/components/Pagination.svelte';
	import StatusTag from '$lib/components/StatusTag.svelte';
	import Tabs from '$lib/components/Tabs.svelte';
	import * as m from '$lib/i18n/messages';
	import { isAdmin } from '$lib/permissions/isAdmin';
	import { getSession } from '$lib/session/context';
	import { notifications, Notification } from '$lib/stores/notificationStore';
	import { MAX_PAGE_SIZE, PAGE_QUERY_PARAM, PAGE_SIZE_QUERY_PARAM } from '$lib/utils/pagination';

	import { resolve } from '$app/paths';

	type AchievementClaimTableData = AchievementClaim & {
		user: User;
		_count: {
			endorsements: number;
		};
		// P4: server-computed per row — whether this viewer may follow the claimant's
		// name to their member profile. Governs only the profile link, never whether
		// the row or its claim-detail affordance is shown.
		profileLinkable: boolean;
	};

	interface Props {
		pageSize?: number;
		page?: number;
		totalCount: number;
		enableInvites?: boolean;
	}

	let {
		pageSize = $bindable(MAX_PAGE_SIZE),
		page = $bindable(1),
		totalCount,
		enableInvites = false
	}: Props = $props();

	let claims: AchievementClaimTableData[] = $state([]);
	let outstandingInvites: (ClaimEndorsement & { creator: User })[] = $state([]);
	let inviteCount: number | undefined = $state(undefined);
	let category: 'AchievementClaim' | 'ClaimEndorsement' = $state('AchievementClaim');
	let loading = $state(true);
	let deleteModalVisible = $state(false);
	let inviteToDelete: (ClaimEndorsement & { creator: User }) | null = $state(null);

	const session = getSession();
	const achievementId: string = getContext('achievementId');

	// The invites API doesn't supply a per-row `profileLinkable` (membership/visibility),
	// so the endorsement/invite-creator name links to the profile only for the creator
	// themselves or an admin. Admins may open any user's (incl. a non-member's) profile;
	// broader member→member linking here is deferred to the moderation fast-follow.
	const viewerIsAdmin = $derived(isAdmin($session?.user));

	const getFetchUrl = (pageToFetch: number) => {
		if (category == 'AchievementClaim')
			return `/api/v1/achievementClaims?achievementId=${achievementId}&${PAGE_QUERY_PARAM}=${pageToFetch}&${PAGE_SIZE_QUERY_PARAM}=${pageSize}`;
		return `/api/v1/achievements/${achievementId}/invites?${PAGE_QUERY_PARAM}=${pageToFetch}&${PAGE_SIZE_QUERY_PARAM}=${pageSize}&includeCount=${
			inviteCount === undefined
		}`;
	};

	const getData = async (pageToFetch: number) => {
		loading = true;
		const res = await fetch(getFetchUrl(pageToFetch));
		if (!res.ok) {
			// Dismissable: the layout pins notifications over the nav, so an error the
			// user cannot close would block navigation on an otherwise working page.
			try {
				const errorBody = await res.json();
				notifications.add(
					new Notification(errorBody.message || 'Error fetching data.', true, 'error')
				);
			} catch {
				notifications.add(new Notification('Error fetching data.', true, 'error'));
			}
			loading = false;
			return;
		}
		const responseJson = await res.json();
		({ page, pageSize } = responseJson.meta);
		if (category == 'AchievementClaim') claims = responseJson.data;
		else {
			outstandingInvites = responseJson.data;
			if (responseJson.meta?.totalCount) inviteCount = responseJson.meta.totalCount;
		}
		loading = false;
	};

	const setTab = (tab: 'AchievementClaim' | 'ClaimEndorsement') => {
		if (category == tab) return;
		category = tab;
		getData(1);
	};

	const tabItems = [
		{
			id: 'AchievementClaim',
			name: m.cuddly_antsy_rabbit_cook(),
			onClick: () => {
				setTab('AchievementClaim');
			}
		},
		{
			id: 'ClaimEndorsement',
			name: m.petty_tidy_pug_file(),
			onClick: () => {
				setTab('ClaimEndorsement');
			}
		}
	];

	const showDeleteModal = (invite: ClaimEndorsement & { creator: User }) => {
		inviteToDelete = invite;
		deleteModalVisible = true;
	};

	const closeDeleteModal = () => {
		deleteModalVisible = false;
		inviteToDelete = null;
	};

	const deleteInvite = async () => {
		if (!inviteToDelete) return;

		try {
			const res = await fetch(
				`/api/v1/achievements/${achievementId}/invites/${inviteToDelete.id}`,
				{
					method: 'DELETE'
				}
			);

			if (!res.ok) {
				const errorBody = await res.json();
				notifications.add(
					new Notification(errorBody.message || m.bad_ok_jackdaw_link(), false, 'error')
				);
				return;
			}

			notifications.add(new Notification(m.frail_kind_mule_enchant(), true, 'success'));
			// Refresh the data after successful deletion
			getData(page);
		} catch {
			notifications.add(new Notification(m.bad_ok_jackdaw_link(), false, 'error'));
		} finally {
			closeDeleteModal();
		}
	};

	onMount(() => {
		if (totalCount === 0) {
			loading = false;
			return;
		}
		getData(page);
	});
</script>

{#if loading}
	<LoadingSpinner />
{:else}
	<div>
		<div class="flex justify-between">
			<div
				class="text-sm font-medium text-center text-gray-500 border-b border-gray-200 dark:text-gray-400 dark:border-gray-700"
			>
				{#if enableInvites}
					<Tabs items={tabItems} currentItemId={category} />
				{/if}
			</div>
			<Pagination
				paging={{
					page,
					count: category == 'AchievementClaim' ? totalCount : (inviteCount ?? 0),
					pageSize,
					action: getData
				}}
			/>
		</div>
		{#if category == 'AchievementClaim'}
			<table class="w-full text-sm text-left text-gray-500 dark:text-gray-400">
				<thead
					class="text-xs text-gray-700 uppercase bg-gray-50 dark:bg-gray-700 dark:text-gray-400"
				>
					<tr>
						<th scope="col" class="px-6 py-3"> {m.elegant_house_ray_describe()} </th>
						<th scope="col" class="px-6 py-3"> {m.weary_serious_marten_change()} </th>
						<th scope="col" class="px-6 py-3"> {m.early_calm_cuckoo_cook()} </th>
						<th scope="col" class="px-6 py-3"> {m.stout_teary_hound_support()} </th>
					</tr>
				</thead>
				<tbody>
					{#each claims || [] as memberClaim (memberClaim.id)}
						{#if memberClaim.user && memberClaim._count}
							<tr class="bg-white border-b dark:bg-gray-800 dark:border-gray-700">
								<th
									scope="row"
									class="px-6 py-4 font-medium text-gray-900 whitespace-nowrap dark:text-white"
								>
									{#if memberClaim.profileLinkable}
										<a href={resolve(`/members/${memberClaim.userId}`)} class="hover:underline">
											{memberClaim.user?.givenName}
											{memberClaim.user?.familyName}
										</a>
									{:else}
										{memberClaim.user?.givenName}
										{memberClaim.user?.familyName}
									{/if}
									{#if $session?.user?.id == memberClaim.user.id}({m.red_aqua_mule_jest()}){/if}
								</th>
								<td class="px-6 py-4">
									<StatusTag
										status={memberClaim.claimStatus}
										validFrom={memberClaim.validFrom}
										validUntil={memberClaim.validUntil}
									/>
								</td>
								<td class="px-6 py-4">
									{memberClaim._count.endorsements}
								</td>
								<td class="px-6 py-4">
									{#if $session?.user?.id}
										<a href={resolve(`/claims/${memberClaim.id}`)}>
											<Button text={m.happy_next_robin_clasp()} />
										</a>
									{/if}
								</td>
							</tr>
						{/if}
					{/each}
					{#if !totalCount}
						<tr class="bg-white border-b dark:bg-gray-800 dark:border-gray-700 w-full">
							<td colspan="4" class="px-6 py-4 text-center text-gray-500 dark:text-gray-400">
								{m.flat_home_sparrow_support()}
							</td>
						</tr>
					{/if}
				</tbody>
			</table>
		{/if}
		{#if category == 'ClaimEndorsement'}
			<table class="w-full text-sm text-left text-gray-500 dark:text-gray-400">
				<thead
					class="text-xs text-gray-700 uppercase bg-gray-50 dark:bg-gray-700 dark:text-gray-400"
				>
					<tr>
						<th scope="col" class="px-6 py-3"> {m.tiny_stout_turtle_ask()} </th>
						<th scope="col" class="px-6 py-3"> {m.sleek_true_oryx_spin()} </th>
						<th scope="col" class="px-6 py-3"> {m.bad_bold_shrimp_express()} </th>
						<th scope="col" class="px-6 py-3"> {m.stout_teary_hound_support()} </th>
					</tr>
				</thead>
				<tbody>
					{#each outstandingInvites || [] as invite (invite.id)}
						<tr class="bg-white border-b dark:bg-gray-800 dark:border-gray-700">
							<th
								scope="row"
								class="px-6 py-4 font-medium text-gray-900 whitespace-nowrap dark:text-white"
							>
								<a href={resolve(`/invites/${invite.id}`)} class="hover:underline">
									{invite.inviteeEmail}
								</a>
							</th>
							<td class="px-6 py-4">
								{#if invite.creator && ($session?.user?.id === invite.creatorId || viewerIsAdmin)}
									<a href={resolve(`/members/${invite.creatorId}`)} class="hover:underline">
										{invite.creator?.givenName ?? ''}
										{invite.creator?.familyName ?? ''}
									</a>
								{:else if invite.creator}
									{invite.creator?.givenName ?? ''}
									{invite.creator?.familyName ?? ''}
								{/if}
								{#if $session?.user?.id == invite.creatorId}({m.red_aqua_mule_jest()}){/if}
								{#if !invite.creator}N/A{/if}
							</td>
							<td class="px-6 py-4">
								{invite.createdAt}
							</td>
							<td class="px-6 py-4">
								{#if $session?.user?.id === invite.creatorId || viewerIsAdmin}
									<IconButton
										id="trash-button"
										src={FaSolidTrash}
										text={m.wide_acidic_racoon_read()}
										size="16"
										onclick={() => showDeleteModal(invite)}
									/>
								{/if}
							</td>
						</tr>
					{/each}
					{#if !outstandingInvites.length}
						<tr class="bg-white border-b dark:bg-gray-800 dark:border-gray-700 w-full">
							<td colspan="4" class="px-6 py-4 text-center text-gray-500 dark:text-gray-400">
								{m.mellow_sea_hound_jest()}
							</td>
						</tr>
					{/if}
				</tbody>
			</table>
		{/if}
	</div>
{/if}

<!-- Delete confirmation modal -->
<Modal
	visible={deleteModalVisible}
	title={m.calm_weird_robin_startle()}
	onclose={closeDeleteModal}
	actions={[
		{
			label: m.calm_steady_lynx_cancel(),
			submodule: 'secondary',
			onClick: closeDeleteModal
		},
		{
			label: m.firm_steady_boar_delete(),
			submodule: 'danger',
			onClick: deleteInvite
		}
	]}
>
	<p>
		{m.shy_dry_dingo_emerge()} <strong>{inviteToDelete?.inviteeEmail}</strong>?
	</p>
	<p class="text-sm text-gray-500 mt-2">
		{m.curly_early_mouse_feel()}
	</p>
</Modal>
