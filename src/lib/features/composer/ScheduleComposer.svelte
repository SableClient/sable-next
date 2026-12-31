<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DateTimeField from '#lib/ui/primitives/DateTimeField.svelte';
  import DialogActions from '#lib/ui/primitives/DialogActions.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';

  import { presetOffsets, scheduleAt, scheduleInputs } from './schedule-time.js';

  interface Props {
    open?: boolean;
    empty: boolean;
    dueTs?: number | null;
    onSchedule: (dueTs: number) => void;
  }

  let { open = $bindable(false), empty, dueTs = null, onSchedule }: Props = $props();

  let heading = $state<HTMLHeadingElement>();
  let moment = $derived(momentOf(dueTs));

  let chosen = $derived(scheduleAt(moment.slice(0, 10), moment.slice(11, 16), Date.now()));

  function momentOf(ts: number | null): string {
    const { date, time } = scheduleInputs(ts);
    return date === '' ? '' : `${date}T${time}`;
  }

  function reset(): void {
    moment = momentOf(dueTs);
  }

  function confirm(dueTs: number): void {
    open = false;
    reset();
    onSchedule(dueTs);
  }

  function cancel(): void {
    open = false;
    reset();
  }

  function focusHeading(event: Event): void {
    event.preventDefault();
    heading?.focus();
  }

  function submit(): void {
    if (!empty && chosen !== null) confirm(chosen);
  }
</script>

<DialogFrame
  bind:open
  variant="verification"
  label={i18n.t('composer.scheduleTitle')}
  onOpenAutoFocus={focusHeading}
  onConfirm={submit}
>
  <div class="schedule">
    <h2 bind:this={heading} tabindex="-1">{i18n.t('composer.scheduleTitle')}</h2>
    <p class="explain">{i18n.t('composer.scheduleExplain')}</p>

    {#if empty}
      <Alert variant="warning">{i18n.t('composer.scheduleEmpty')}</Alert>
    {/if}

    <div class="presets">
      {#each presetOffsets as preset (preset.key)}
        <Button
          variant="ghost"
          disabled={empty}
          onclick={() => {
            moment = momentOf(preset.at(Date.now()));
          }}
        >
          {i18n.t(`composer.schedule${preset.key}`)}
        </Button>
      {/each}
    </div>

    <DateTimeField label={i18n.t('common.dateAndTime')} bind:value={moment} />

    {#if moment !== '' && chosen === null}
      <Alert variant="critical" role="alert">{i18n.t('composer.schedulePast')}</Alert>
    {/if}

    <DialogActions>
      <Button type="button" variant="ghost" onclick={cancel}>
        {i18n.t('common.cancel')}
      </Button>
      <Button type="submit" variant="primary" disabled={empty || chosen === null}>
        {i18n.t('composer.scheduleConfirm')}
      </Button>
    </DialogActions>
  </div>
</DialogFrame>

<style>
  .schedule {
    display: grid;
    gap: var(--space-400);
    width: min(26rem, calc(100vw - 2rem));
  }

  h2 {
    font-size: var(--font-size-heading);
    margin: 0;
    outline: none;
  }

  .explain {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    line-height: 1.45;
    margin: 0;
  }

  .presets {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-300);
  }
</style>
