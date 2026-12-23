/* A form region in steps (umf.ux steps): the action's inputs asked a few at a
   time with ux-builder's Wizard ("Step 2 of 4: Title", the step list, Back
   and Continue), each step checked before the next, and a last step that
   shows every answer with a Change link back to its step (ReviewConfirm)
   before the form is sent. The answers live in the form region's own form
   state, so a step's problems show beside its fields as well as in the
   summary, and a field the app refuses after sending takes the person back
   to its step. */
import { useState, type ReactNode } from "react";
import { ReviewConfirm, Wizard, useFormState } from "@ux-builder/ui/patterns";
import type { FormStep } from "../definition";
import { InputControl } from "../actions";
import { text, type InputSpec, type Scope } from "../runtime";

type Form = ReturnType<typeof useFormState>;
export type GoTo = (step: number) => void;

export interface StepGroup { id: string; title: string; description?: string; inputs: InputSpec[] }

/** The steps with their inputs, in order; an input no step names is asked in the last. */
export function stepGroups(steps: FormStep[], inputs: InputSpec[], scope: Scope): StepGroup[] {
  const byId = new Map(inputs.map((s) => [s.id, s]));
  const placed = new Set<string>();
  const groups = steps.map((st) => {
    const own = st.parameters.map((p) => byId.get(p)).filter((s): s is InputSpec => !!s && !placed.has(s.id));
    own.forEach((s) => placed.add(s.id));
    return { id: st.id, title: text(st.title, scope), description: st.description ? text(st.description, scope) : undefined, inputs: own };
  });
  const rest = inputs.filter((s) => !placed.has(s.id));
  if (groups.length && rest.length) groups[groups.length - 1].inputs.push(...rest);
  return groups.filter((g) => g.inputs.length);
}

/** An answer as the review shows it: an option's words, yes or no, a file's name, or what was typed. */
export function answerText(spec: InputSpec, value: unknown, scope: Scope): string {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return "Not given";
  if (spec.control === "checkbox" || spec.control === "switch") return value ? "Yes" : "No";
  if (spec.control === "upload") return typeof value === "object" && value && "name" in value ? String((value as { name: unknown }).name) : "A file";
  const options = spec.options?.(scope) ?? [];
  const labelOf = (v: unknown) => options.find((o) => o.value === String(v))?.label ?? String(v);
  return Array.isArray(value) ? value.map(labelOf).join(", ") : labelOf(value);
}

interface FormStepsProps {
  groups: StepGroup[];
  form: Form;
  scope: Scope;
  title?: string;
  submitLabel: string;
  /** Said before the submit button on the last step: what sending does. */
  consequence?: string;
  /** A refusal that names no field, shown on the last step. */
  general?: ReactNode;
  /** Sends the form (the region's own submit); goTo returns to a step. */
  onFinish(goTo: GoTo): void;
}

export function FormSteps({ groups, form, scope, title, submitLabel, consequence, general, onFinish }: FormStepsProps) {
  // The fields whose problems are shown beside them: those of a step that was checked, until the whole form is.
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const stepForm: Form = {
    ...form,
    field: (name: string) => {
      const f = form.field(name);
      return !f.error && checked.has(name) && form.errors[name] ? { ...f, error: form.errors[name] } : f;
    },
  };
  const steps = groups.map((g) => ({
    id: g.id,
    title: g.title,
    content: (
      <>
        {g.description ? <p className="app-rt-steps__description">{g.description}</p> : null}
        {g.inputs.map((s) => <InputControl key={s.id} spec={s} form={stepForm} scope={scope} />)}
      </>
    ),
    validate: () => {
      const problems = Object.fromEntries(g.inputs.map((s) => [s.id, form.errors[s.id]]).filter(([, m]) => m));
      if (Object.keys(problems).length) setChecked((c) => new Set([...c, ...Object.keys(problems)]));
      return problems;
    },
  }));
  const review = (_data: unknown, { goTo }: { goTo: GoTo }) => (
    <>
      {general}
      <ReviewConfirm title={null} submitLabel={null} consequence={consequence}
        sections={groups.map((g) => ({
          id: `review-${g.id}`,
          title: g.title,
          href: "#",
          answers: g.inputs.map((s) => ({ label: s.label, value: answerText(s, form.values[s.id], scope) })),
        }))}
        onChange={(section: { id: string }) => goTo(groups.findIndex((g) => `review-${g.id}` === section.id))} />
    </>
  );
  return (
    <Wizard className="app-rt-steps" title={title} steps={steps} review={review} finishLabel={submitLabel} busy={form.busy}
      onFinish={(_data: unknown, { goTo }: { goTo: GoTo }) => onFinish(goTo)} />
  );
}
