<script lang="ts">
  import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon';
  import XIcon from 'phosphor-svelte/lib/XIcon';

  import { i18n } from '#lib/i18n.js';
  import { settingFocusId } from '#lib/settings/registry.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import AppPageShell from '#lib/ui/primitives/AppPageShell.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';
  import { bindingFromEvent, formatBinding } from '#lib/ui/shortcuts/binding.js';
  import {
    conflictsWith,
    effectiveShortcuts,
    isRebound,
    rebind,
    resetAllBindings,
    resetBinding,
    shortcutCapture,
    unbind,
  } from '#lib/ui/shortcuts/bindings.svelte.js';
  import { isMacPlatform } from '#lib/ui/shortcuts/global-shortcuts.js';
  import { SHORTCUT_CATEGORIES, SHORTCUTS, type ShortcutId } from '#lib/ui/shortcuts/shortcuts.js';

  import '#lib/ui/primitives/settings-row.css';

  let capturing = $state<ShortcutId | null>(null);
  let rejected = $state<string | null>(null);
  let isMac = $derived(isMacPlatform());
  let shortcuts = $derived(effectiveShortcuts());
  let rebound = $derived(SHORTCUTS.some((shortcut) => isRebound(shortcut.id)));

  $effect(() => {
    shortcutCapture.active = capturing !== null;
    return () => {
      shortcutCapture.active = false;
    };
  });

  function shortcutAnchor(id: ShortcutId): string {
    return `shortcut-${settingFocusId(id.replace('.', '-'))}`;
  }

  function label(id: ShortcutId): string {
    const shortcut = SHORTCUTS.find((candidate) => candidate.id === id);
    return shortcut ? i18n.t(shortcut.labelKey) : id;
  }

  function capture(id: ShortcutId, event: KeyboardEvent): void {
    event.preventDefault();
    if (event.key === 'Escape') {
      event.stopPropagation();
      capturing = null;
      rejected = null;
      return;
    }
    const binding = bindingFromEvent(event, isMac);
    if (binding === null) return;

    const taken = conflictsWith(id, binding, isMac);
    if (taken.length > 0) {
      rejected = label(taken[0] as ShortcutId);
      return;
    }

    rebind(id, binding);
    capturing = null;
    rejected = null;
  }
</script>

<AppPageShell
  maxWidth="56rem"
  title={i18n.t('settings.keyboard')}
  density="compact"
  class="keyboard-settings-page"
>
  <div class="keyboard-settings">
    {#if rejected}
      <Alert variant="warning">{i18n.t('shortcuts.conflict', { name: rejected })}</Alert>
    {/if}

    {#each SHORTCUT_CATEGORIES as category (category.id)}
      {const items = $derived(shortcuts.filter((shortcut) => shortcut.category === category.id))}
      <SettingsSection
        title={i18n.t(category.labelKey)}
        headingId="shortcuts-settings-{category.id}"
      >
        <ul class="settings-rows">
          {#each items as shortcut (shortcut.id)}
            <SettingsRow id={shortcutAnchor(shortcut.id)} title={i18n.t(shortcut.labelKey)}>
              <div class="binding">
                <Button
                  size="small"
                  variant={capturing === shortcut.id ? 'primary' : 'secondary'}
                  class="choice"
                  aria-pressed={capturing === shortcut.id}
                  onclick={() => {
                    capturing = capturing === shortcut.id ? null : shortcut.id;
                    rejected = null;
                  }}
                  onkeydown={(event: KeyboardEvent) => {
                    if (capturing === shortcut.id) capture(shortcut.id, event);
                  }}
                >
                  {capturing === shortcut.id
                    ? i18n.t('shortcuts.pressKeys')
                    : shortcut.binding === ''
                      ? i18n.t('shortcuts.unbound')
                      : formatBinding(shortcut.binding, isMac)}
                </Button>
                {#if shortcut.binding !== ''}
                  <IconButton
                    variant="subtle"
                    label={i18n.t('shortcuts.unbind')}
                    size="small"
                    onclick={() => {
                      unbind(shortcut.id);
                      capturing = null;
                      rejected = null;
                    }}
                  >
                    <XIcon />
                  </IconButton>
                {/if}
                {#if isRebound(shortcut.id)}
                  <IconButton
                    variant="subtle"
                    label={i18n.t('shortcuts.resetOne')}
                    size="small"
                    onclick={() => {
                      resetBinding(shortcut.id);
                      rejected = null;
                    }}
                  >
                    <ArrowCounterClockwiseIcon />
                  </IconButton>
                {/if}
              </div>
            </SettingsRow>
          {/each}
        </ul>
      </SettingsSection>
    {/each}

    {#if rebound}
      <div class="reset-all">
        <Button
          size="small"
          onclick={() => {
            resetAllBindings();
            capturing = null;
            rejected = null;
          }}
        >
          <ArrowCounterClockwiseIcon />
          {i18n.t('shortcuts.resetAll')}
        </Button>
      </div>
    {/if}
  </div>
</AppPageShell>

<style>
  .keyboard-settings {
    display: grid;
    gap: var(--space-400);
  }

  .binding {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  .reset-all {
    display: flex;
    justify-content: flex-end;
  }
</style>
