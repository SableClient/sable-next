<script lang="ts">
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';

  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogActions from '#lib/ui/primitives/DialogActions.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import Slider from '#lib/ui/primitives/Slider.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  interface Props {
    open?: boolean;
    onCreate: (
      question: string,
      answers: string[],
      undisclosed: boolean,
      maxSelections?: number
    ) => void;
  }

  /** MSC3381's ceiling; the core rejects anything past it. */
  const MAX_ANSWERS = 20;

  let { open = $bindable(false), onCreate }: Props = $props();
  let question = $state('');
  let answerIds = 0;
  let answers = $state([blankAnswer(), blankAnswer()]);
  let undisclosed = $state(false);
  let maxSelections = $state(1);
  let filled = $derived(
    answers.map(({ text }) => text.trim()).filter((answer) => answer.length > 0)
  );
  let valid = $derived(
    question.trim().length > 0 &&
      filled.length > 0 &&
      maxSelections > 0 &&
      maxSelections <= answers.length
  );

  function blankAnswer(): { id: number; text: string } {
    answerIds += 1;
    return { id: answerIds, text: '' };
  }

  function reset(): void {
    question = '';
    answers = [blankAnswer(), blankAnswer()];
    undisclosed = false;
    maxSelections = 1;
  }

  function create(): void {
    if (!valid) return;
    const asked = question.trim();
    const options = filled;
    const hidden = undisclosed;
    const picks = maxSelections;
    open = false;
    reset();
    onCreate(asked, options, hidden, picks);
  }

  function cancel(): void {
    open = false;
    reset();
  }
</script>

<DialogFrame bind:open variant="verification" label={i18n.t('composer.pollTitle')}>
  <div class="poll-composer">
    <h2>{i18n.t('composer.pollTitle')}</h2>

    <FormField fieldId="poll-question" label={i18n.t('composer.pollQuestion')}>
      <TextInput id="poll-question" bind:value={question} autocomplete="off" />
    </FormField>

    <fieldset class="answers">
      <legend>{i18n.t('composer.pollAnswers')}</legend>
      {#each answers as answer, index (answer.id)}
        <div class="answer">
          <TextInput
            id={`poll-answer-${String(index)}`}
            bind:value={answer.text}
            autocomplete="off"
            aria-label={i18n.t('composer.pollAnswerNumber', { number: index + 1 })}
          />
          <Button
            variant="ghost"
            disabled={answers.length <= 1}
            aria-label={i18n.t('composer.pollRemoveAnswer', { number: index + 1 })}
            onclick={() => {
              if (maxSelections === answers.length) maxSelections -= 1;
              answers = answers.filter((other) => other !== answer);
            }}
          >
            <TrashIcon />
          </Button>
        </div>
      {/each}
      {#if answers.length < MAX_ANSWERS}
        <Button
          variant="ghost"
          class="add-answer"
          onclick={() => {
            if (maxSelections === answers.length) maxSelections += 1;
            answers = [...answers, blankAnswer()];
          }}
        >
          {i18n.t('composer.pollAddAnswer')}
        </Button>
      {/if}
    </fieldset>

    <div class="undisclosed">
      <span>{i18n.t('composer.pollUndisclosed')}</span>
      <Switch bind:checked={undisclosed} label={i18n.t('composer.pollUndisclosed')} />
    </div>
    <div class="max-selection">
      <div class="max-selection-textual">
        <label for="poll-max-selection">{i18n.t('composer.pollMaxSelection')}</label>
        <input
          id="poll-max-selection"
          class="form-control max-selection-input"
          min="1"
          max={answers.length}
          type="number"
          aria-label={i18n.t('composer.pollMaxSelection')}
          bind:value={maxSelections}
        />
      </div>
      <Slider
        max={answers.length}
        label={i18n.t('composer.pollMaxSelection')}
        bind:value={maxSelections}
      />
    </div>

    <DialogActions>
      <Button variant="ghost" onclick={cancel}>{i18n.t('common.cancel')}</Button>
      <Button disabled={!valid} onclick={create}>{i18n.t('composer.pollCreate')}</Button>
    </DialogActions>
  </div>
</DialogFrame>

<style>
  .poll-composer {
    display: grid;
    gap: var(--space-400);
  }

  h2 {
    font-size: var(--font-size-heading);
    margin: 0;
  }

  .answers {
    border: 0;
    display: grid;
    gap: var(--space-300);
    margin: 0;
    padding: 0;
  }

  legend {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    padding: 0 0 var(--space-200);
  }

  .answer {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  .answer :global(input) {
    flex: 1;
  }

  .undisclosed {
    align-items: center;
    display: flex;
    gap: var(--space-300);
    justify-content: space-between;
  }

  .max-selection {
    display: flex;
    flex-direction: column;
    gap: var(--space-300);
  }

  .max-selection-textual {
    align-items: center;
    display: flex;
    gap: var(--space-300);
    justify-content: space-between;
  }

  .max-selection-input {
    width: var(--space-900);
  }
</style>
