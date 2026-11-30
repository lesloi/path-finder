import { Pencil } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { PaceSlider, tip } from '../components/index.ts';
import { formatPace, type PaceUnit } from '../core/index.ts';
import { criteriaText, routesText, type Language } from '../i18n/index.ts';

// The pace the durations are estimated at, and, with `onChange`, a pencil that opens a slider to change it and
// closes it again.
export function RoutePace({
  paceUnit,
  language,
  pace,
  onChange,
  onEditingChange,
}: {
  paceUnit: PaceUnit;
  language: Language;
  pace: number;
  onChange?: (pace: number) => void;
  /** Says whether the slider is open, so the row around it can make room. */
  onEditingChange?: (editing: boolean) => void;
}) {
  const t = { ...criteriaText[language], ...routesText[language] };
  const [editing, setEditing] = useState(false);
  const editor = useRef<HTMLDivElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  // The focus goes to the slider where the user asked to edit, and back to the pencil, which is a new one, when they close it.
  useEffect(() => {
    if (editing) editor.current?.querySelector('input')?.focus();
    else if (wasEditing.current) edit.current?.focus();
    wasEditing.current = editing;
    onEditingChange?.(editing);
  }, [editing, onEditingChange]);
  const pencil = onChange && (
    <button
      type="button"
      ref={edit}
      data-testid="routes-pace-edit"
      // `relative` keeps the button above the slider, which is pulled up over its lower part.
      className="group relative grid size-touch flex-none place-items-center rounded-full text-ink aria-pressed:text-accent"
      {...tip(t.editPace, 'bottom-start')}
      aria-pressed={editing}
      onClick={() => setEditing(!editing)}
    >
      {/* The hover stays on the icon: the text sits under the right of the target, which must stay 44 px. */}
      <span className="grid size-8 place-items-center rounded-full group-hover:bg-surface-2">
        <Pencil size={18} aria-hidden />
      </span>
    </button>
  );
  // The pencil stays where it is: before the pace, which the slider then spans the width under.
  if (editing && onChange) {
    return (
      <div
        ref={editor}
        data-testid="routes-pace"
        className="w-full text-sm text-ink-2 [&_output]:text-lg [&_input]:-mt-3"
      >
        <PaceSlider
          label={t.pace}
          pace={pace}
          paceUnit={paceUnit}
          language={language}
          testId="routes-pace-input"
          leading={pencil}
          onChange={onChange}
        />
      </div>
    );
  }
  return (
    <div data-testid="routes-pace" className="flex items-center gap-0.5 text-sm text-ink-2">
      {pencil}
      {/* The negative margin tucks the text against the pencil; without a pencil it would push the text out of the row. */}
      <span className={`${pencil ? '-ml-1 ' : ''}flex min-h-touch items-center`}>
        {/* The row is tight: the figures read alone where the desktop column is narrow, and the full label stays for
            assistive technology. */}
        <span className="sr-only">{t.estimatedPace(formatPace(pace, paceUnit, language))}</span>
        <span aria-hidden>
          <span className="desktop:hidden">{t.paceShort(formatPace(pace, paceUnit, language))}</span>
          <span className="hidden desktop:inline">{formatPace(pace, paceUnit, language)}</span>
        </span>
      </span>
    </div>
  );
}
