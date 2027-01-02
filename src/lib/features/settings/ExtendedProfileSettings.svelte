<script lang="ts">
  import type { ProfileView } from '#src/generated/protocol';
  import { redact } from '#lib/privacy/redact.js';
  import { i18n } from '#lib/i18n.js';

  import { useCoreClient } from '#lib/core/context.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import { Loader } from '#lib/ui/loader.svelte.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import '#lib/ui/primitives/settings-row.css';

  interface Props {
    profile: ProfileView;
  }

  let { profile }: Props = $props();
  const core = useCoreClient();
  const details = new Loader(
    async () => {
      const [emails, ignored] = await Promise.all([
        core.rpc.account.contacts(),
        core.rpc.account.ignoredUsers(),
      ]);
      return { emails, ignored };
    },
    { resetOn: () => `${core.session?.user_id}/${profile.user_id}` }
  );
  let emails = $derived(details.data?.emails ?? []);
  let ignored = $derived(details.data?.ignored ?? []);
  let userToBlock = $state('');
  let saving = $state<string | null>(null);
  let actionError = $state<string | null>(null);
  let error = $derived(
    actionError ?? (details.failed ? i18n.t('settings.accountDetailsLoadFailed') : null)
  );

  function setIgnored(next: string[]): void {
    if (details.data) details.set({ ...details.data, ignored: next });
  }

  async function block(): Promise<void> {
    const userId = userToBlock.trim();
    if (!userId || saving) return;
    saving = 'block';
    actionError = null;
    try {
      await core.setUserIgnored(userId, true);
      if (!ignored.includes(userId)) setIgnored([...ignored, userId].sort());
      userToBlock = '';
    } catch {
      actionError = i18n.t('settings.blockedUsersSaveFailed');
    } finally {
      saving = null;
    }
  }

  async function unblock(userId: string): Promise<void> {
    if (saving) return;
    saving = userId;
    actionError = null;
    try {
      await core.setUserIgnored(userId, false);
      setIgnored(ignored.filter((entry) => entry !== userId));
    } catch {
      actionError = i18n.t('settings.blockedUsersSaveFailed');
    } finally {
      saving = null;
    }
  }
</script>

<div class="profile-stack">
  {#if error}<Alert variant="critical" aria-live="polite">{error}</Alert>{/if}

  <SettingsSection title={i18n.t('settings.contactInformation')} headingId="account-contact">
    <div class="settings-form form-row">
      {#if emails.length}
        {#each emails as email (email)}
          <code>
            {redact(email)}
          </code>
        {/each}
      {:else}
        <span>
          {i18n.t('settings.contactInformationNoEmail')}
        </span>
      {/if}
    </div>
  </SettingsSection>

  <SettingsSection title={i18n.t('settings.blockedUsers')} headingId="account-blocked">
    <div class="settings-form">
      <form
        class="form-row"
        onsubmit={(event) => {
          event.preventDefault();
          void block();
        }}
      >
        <TextInput
          bind:value={userToBlock}
          placeholder={i18n.t('settings.blockedUsersPlaceholder')}
        />
        <Button type="submit" loading={saving === 'block'}>{i18n.t('common.block')}</Button>
      </form>
      {#if ignored.length}
        <details>
          <summary>{i18n.t('settings.blockedUsersList', { count: ignored.length })}</summary>
          <ul class="ignored-users">
            {#each ignored as userId (userId)}
              <li>
                <code>{redact(userId)}</code><Button
                  variant="danger"
                  size="small"
                  loading={saving === userId}
                  onclick={() => void unblock(userId)}
                >
                  {i18n.t('common.unblock')}
                </Button>
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </div>
  </SettingsSection>
</div>

<style>
  .profile-stack {
    display: grid;
    gap: var(--space-400);
    grid-template-columns: minmax(0, 1fr);
  }

  .form-row {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-300);
  }

  .form-row :global(.text-input) {
    flex: 1;
    min-width: 10rem;
  }

  .form-row code,
  .ignored-users code {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  summary {
    cursor: pointer;
  }

  .ignored-users {
    display: grid;
    gap: var(--space-300);
    list-style: none;
    margin: var(--space-300) 0 0;
    padding: 0;
  }

  .ignored-users li {
    align-items: center;
    display: flex;
    gap: var(--space-300);
    justify-content: space-between;
    min-width: 0;
  }

  .ignored-users code {
    flex: 1;
  }
</style>
