<script lang="ts">
  import { type DateValue, parseDateTime } from '@internationalized/date';
  import { DateField, type SegmentPart } from 'bits-ui';
  import './form-control.css';

  import { currentLocale } from '#lib/i18n.js';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { uses24HourClock } from '#lib/ui/date-time.js';
  import { isComposingKey } from '#lib/ui/shortcuts/binding.js';

  interface Props {
    label: string;
    value?: string;
    granularity?: 'day' | 'minute';
    required?: boolean;
  }

  let { label, value = $bindable(''), granularity = 'minute', required = false }: Props = $props();

  const FORMAT_LOCALES = { dmy: 'en-GB', mdy: 'en-US', ymd: 'sv-SE' } as const;

  let appLocale = $derived(currentLocale());
  let hourCycle = $derived<12 | 24>(uses24HourClock() ? 24 : 12);
  let locale = $derived(
    `${preferences.dateFormat === 'auto' ? appLocale : FORMAT_LOCALES[preferences.dateFormat]}-u-hc-${hourCycle === 24 ? 'h23' : 'h12'}`
  );
  let parsed = $derived.by(() => {
    try {
      return value === '' ? undefined : parseDateTime(value);
    } catch {
      return undefined;
    }
  });
</script>

{#snippet group(segments: { part: SegmentPart; value: string; key: string }[], time = false)}
  <span class={['date-time-field-group', { 'date-time-field-time': time }]}>
    {#each segments as { part, value: text, key } (key)}
      <DateField.Segment {part} class="date-time-field-segment">{text}</DateField.Segment>
    {/each}
  </span>
{/snippet}

<DateField.Root
  value={parsed}
  onValueChange={(next: DateValue | undefined) => {
    value = next ? next.toString() : '';
  }}
  {granularity}
  {locale}
  {hourCycle}
  {required}
>
  <div class="date-time-field">
    <DateField.Label class="date-time-field-label">{label}</DateField.Label>
    <DateField.Input
      class="form-control date-time-field-input"
      onkeydown={(event: KeyboardEvent) => {
        if (
          event.key !== 'Enter' ||
          isComposingKey(event) ||
          !(event.target instanceof HTMLElement)
        )
          return;
        event.preventDefault();
        event.target.closest('form')?.requestSubmit();
      }}
    >
      {#snippet children({ segments })}
        {const timeStart = $derived(segments.findIndex((segment) => segment.part === 'hour'))}
        {const keyed = $derived(
          segments.map((segment, index) => ({
            ...segment,
            key: `${segment.part}-${String(index)}`,
          }))
        )}
        {#if timeStart < 0}
          {@render group(keyed)}
        {:else}
          {const dateEnd = $derived(
            keyed[timeStart - 1]?.part === 'literal' ? timeStart - 1 : timeStart
          )}
          {@render group(keyed.slice(0, dateEnd))}
          {@render group(keyed.slice(timeStart), true)}
        {/if}
      {/snippet}
    </DateField.Input>
  </div>
</DateField.Root>

<style>
  .date-time-field {
    display: grid;
    gap: var(--space-200);
  }

  :global(.date-time-field-label) {
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    line-height: var(--line-height-heading);
  }

  :global(.date-time-field-input) {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    width: 100%;
  }

  :global(.date-time-field-input:focus-within) {
    --form-control-line: var(--primary-main);
    --form-control-ring: var(--border-width-600);
  }

  .date-time-field-group {
    display: inline-flex;
  }

  .date-time-field-time {
    border-inline-start: var(--border-width-300) solid var(--form-control-container-line);
    margin-inline-start: var(--space-300);
    padding-inline-start: var(--space-300);
  }

  :global(.date-time-field-segment) {
    border-radius: var(--radius-inner);
    font-variant-numeric: tabular-nums;
  }

  :global(.date-time-field-segment:focus) {
    background: var(--primary-main);
    color: var(--primary-on-main);
    outline: none;
  }

  :global(.date-time-field-segment[data-segment='literal']) {
    color: inherit;
  }
</style>
