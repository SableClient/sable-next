<script lang="ts">
  import type { NetworkProxyView, ProxyInput, ProxyKind } from '#src/generated/protocol';
  import { isCoreError } from '#src/transport';
  import { useCoreClient } from '#lib/core/context.js';
  import PasswordField from '#lib/features/auth/shared/PasswordField.svelte';
  import { i18n } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import Select from '#lib/ui/primitives/Select.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import '#lib/ui/primitives/settings-row.css';

  type Choice = ProxyKind | 'none';

  const core = useCoreClient();
  const id = $props.id();

  let view = $state.raw<NetworkProxyView | null>(null);
  let kind = $state<Choice>('none');
  let host = $state('');
  let port = $state('');
  let username = $state('');
  let password = $state('');
  let saving = $state(false);
  let error = $state<'invalid' | 'failed' | null>(null);

  function load(next: NetworkProxyView): void {
    view = next;
    kind = next.saved?.kind ?? 'none';
    host = next.saved?.host ?? '';
    port = next.saved ? String(next.saved.port) : '';
    username = next.saved?.username ?? '';
    password = '';
  }

  $effect(() => {
    let cancelled = false;
    core.rpc.session
      .networkProxy()
      .then((next) => {
        if (!cancelled) load(next);
      })
      .catch((reason: unknown) => {
        if (!isCoreError(reason, 'unsupported')) {
          console.warn('[sable settings] network proxy not read', reason);
        }
      });
    return () => {
      cancelled = true;
    };
  });

  const portNumber = $derived(/^\d+$/.test(port.trim()) ? Number(port) : 0);
  const complete = $derived(
    kind === 'none'
      ? view !== null && (view.saved !== null || view.unreadable)
      : host.trim() !== '' && portNumber >= 1 && portNumber <= 65535
  );

  async function save(): Promise<void> {
    if (saving || !complete) return;
    saving = true;
    error = null;
    const proxy: ProxyInput | null =
      kind === 'none'
        ? null
        : {
            kind,
            host: host.trim(),
            port: portNumber,
            username: username.trim(),
            password: password === '' ? null : password,
          };
    try {
      await core.rpc.session.setNetworkProxy({ proxy });
      load(await core.rpc.session.networkProxy());
    } catch (reason) {
      error = isCoreError(reason, 'invalid_url') ? 'invalid' : 'failed';
      if (error === 'failed') console.warn('[sable settings] network proxy not saved', reason);
    } finally {
      saving = false;
    }
  }
</script>

{#if view}
  <form
    class="settings-form"
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
  >
    <p class="settings-description">{i18n.t('settings.networkProxyHint')}</p>
    {#if view.unreadable}
      <Alert variant="critical" role="alert">{i18n.t('settings.networkProxyUnreadable')}</Alert>
    {/if}
    <FormField fieldId="{id}-kind" label={i18n.t('settings.networkProxyType')}>
      <Select
        bind:value={kind}
        disabled={saving}
        aria-label={i18n.t('settings.networkProxyType')}
        items={[
          { value: 'none', label: i18n.t('settings.networkProxyNone') },
          { value: 'http', label: 'HTTP' },
          { value: 'socks5', label: 'SOCKS5' },
        ]}
      />
    </FormField>
    {#if kind !== 'none'}
      <FormField fieldId="{id}-host" label={i18n.t('settings.networkProxyHost')}>
        <TextInput
          id="{id}-host"
          bind:value={host}
          disabled={saving}
          placeholder="proxy.example.org"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
        />
      </FormField>
      <FormField fieldId="{id}-port" label={i18n.t('settings.networkProxyPort')}>
        <TextInput
          id="{id}-port"
          bind:value={port}
          disabled={saving}
          inputmode="numeric"
          placeholder="8080"
          autocomplete="off"
        />
      </FormField>
      <FormField fieldId="{id}-username" label={i18n.t('settings.networkProxyUsername')}>
        <TextInput
          id="{id}-username"
          bind:value={username}
          disabled={saving}
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
        />
      </FormField>
      <FormField fieldId="{id}-password" label={i18n.t('settings.networkProxyPassword')}>
        <PasswordField
          id="{id}-password"
          bind:value={password}
          disabled={saving}
          required={false}
          autocomplete="off"
        />
      </FormField>
      {#if view.saved?.has_password}
        <p class="hint">{i18n.t('settings.networkProxyPasswordKept')}</p>
      {/if}
    {/if}
    {#if error}
      <Alert variant="critical" role="alert">
        {i18n.t(
          error === 'invalid' ? 'settings.networkProxyInvalid' : 'settings.networkProxyFailed'
        )}
      </Alert>
    {/if}
    {#if view.restart_needed}
      <Alert variant="warning" role="status">{i18n.t('settings.networkProxyRestart')}</Alert>
    {/if}
    <div>
      <Button type="submit" variant="primary" size="small" disabled={!complete} loading={saving}>
        {i18n.t('common.save')}
      </Button>
    </div>
  </form>
{/if}
