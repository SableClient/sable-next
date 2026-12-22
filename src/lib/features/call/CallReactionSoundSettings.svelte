<script lang="ts">
  import PlayIcon from 'phosphor-svelte/lib/PlayIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { nativeFilePicker } from '#lib/platform/native-file-picker.js';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import SettingsAnchorLink from '#lib/ui/primitives/SettingsAnchorLink.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import '#lib/ui/primitives/file-button.css';
  import '#lib/ui/primitives/settings-row.css';

  import {
    CUSTOM_CHIME_MAX_BYTES,
    CUSTOM_CHIME_MAX_SECONDS,
    CustomChimeError,
    readCustomChime,
  } from '../notifications/custom-chime';
  import { playReactionClip } from '../notifications/sound';
  import { CustomReactions, type CustomReaction } from './custom-reactions.svelte';

  const core = useCoreClient();
  const custom = new CustomReactions(core.rpc);
  let emoji = $state('');
  let name = $state('');
  let busy = $state(false);
  let canUpload = $derived(!busy && emoji.trim() !== '' && name.trim() !== '');

  void custom.load().catch((error: unknown) => {
    console.warn('[sable call] custom reaction sounds unreadable', error);
  });

  async function upload(file: File): Promise<void> {
    busy = true;
    try {
      const bytes = new Uint8Array(await readCustomChime(file));
      const url = await core.media.uploadMedia(file.type || 'audio/*', bytes);
      await custom.add({ name: name.trim(), emoji: emoji.trim(), url });
      emoji = '';
      name = '';
    } catch (error) {
      if (error instanceof CustomChimeError) {
        toasts.error(
          i18n.t(`settings.notificationChimeErrors.${error.problem}`, {
            size: CUSTOM_CHIME_MAX_BYTES / 1_000_000,
            seconds: CUSTOM_CHIME_MAX_SECONDS,
          })
        );
      } else {
        console.warn('[sable call] custom reaction sound upload failed', error);
        toasts.error(i18n.t('errors.actionFailed'));
      }
    } finally {
      busy = false;
    }
  }

  async function remove(url: string): Promise<void> {
    busy = true;
    try {
      await custom.remove(url);
    } catch (error) {
      console.warn('[sable call] custom reaction sound removal failed', error);
      toasts.error(i18n.t('errors.actionFailed'));
    } finally {
      busy = false;
    }
  }

  function preview(reaction: CustomReaction): void {
    playReactionClip(reaction.url, () =>
      core.rpc.calls.reactionSound({ source: reaction.url })
    ).catch((error: unknown) => console.warn('[sable call] reaction sound preview failed', error));
  }
</script>

<section class="settings-form" aria-labelledby="call-reaction-sounds">
  <div class="settings-heading-row">
    <h3 id="call-reaction-sounds" data-settings-outline>
      {i18n.t('settings.callReactionSounds')}
    </h3>
    <SettingsAnchorLink anchor="call-reaction-sounds" />
  </div>
  <p class="hint settings-description">
    {i18n.t('settings.callReactionSoundsHint', {
      size: CUSTOM_CHIME_MAX_BYTES / 1_000_000,
      seconds: CUSTOM_CHIME_MAX_SECONDS,
    })}
  </p>

  {#if custom.list.length > 0}
    <ul class="settings-item-list">
      {#each custom.list as reaction (reaction.url)}
        <li>
          <span class="settings-item-text">{reaction.emoji} {reaction.name}</span>
          <IconButton
            variant="subtle"
            size="large"
            label={i18n.t('settings.callReactionSoundPlay', { name: reaction.name })}
            onclick={() => preview(reaction)}
          >
            <PlayIcon />
          </IconButton>
          <IconButton
            variant="subtle"
            size="large"
            label={i18n.t('settings.callReactionSoundRemove', { name: reaction.name })}
            disabled={busy}
            onclick={() => void remove(reaction.url)}
          >
            <TrashIcon />
          </IconButton>
        </li>
      {/each}
    </ul>
  {/if}

  <div class="add-row">
    <TextInput
      class="emoji"
      bind:value={emoji}
      aria-label={i18n.t('settings.callReactionSoundEmoji')}
      placeholder="📯"
      autocomplete="off"
    />
    <TextInput
      bind:value={name}
      aria-label={i18n.t('settings.callReactionSoundName')}
      placeholder={i18n.t('settings.callReactionSoundName')}
      autocomplete="off"
    />
    <label class="file-button btn btn-secondary btn-small" aria-disabled={!canUpload}>
      <input
        {@attach nativeFilePicker}
        type="file"
        accept="audio/*"
        disabled={!canUpload}
        onchange={(event: Event & { currentTarget: HTMLInputElement }) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void upload(file);
        }}
      />
      {i18n.t('settings.notificationChimeUpload')}
    </label>
  </div>
</section>

<style>
  .add-row {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  .add-row :global(.emoji) {
    flex: 0 0 4rem;
    text-align: center;
  }
</style>
