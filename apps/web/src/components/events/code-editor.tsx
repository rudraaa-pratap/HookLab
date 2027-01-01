'use client';

import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { json, jsonParseLinter } from '@codemirror/lang-json';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { linter, lintGutter, lintKeymap } from '@codemirror/lint';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import * as React from 'react';
import { cn } from '@/lib/utils';

export type CodeEditorMode = 'json' | 'text';

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  mode?: CodeEditorMode;
  readOnly?: boolean;
  placeholder?: string;
  minHeight?: string;
  maxHeight?: string;
  ariaLabel?: string;
  className?: string;
}

const hooklabHighlightStyle = HighlightStyle.define([
  { tag: tags.propertyName, color: 'var(--json-key)' },
  { tag: tags.string, color: 'var(--json-string)' },
  { tag: tags.number, color: 'var(--json-number)' },
  { tag: [tags.bool, tags.atom], color: 'var(--json-boolean)' },
  { tag: tags.null, color: 'var(--json-null)' },
  {
    tag: [tags.punctuation, tags.brace, tags.squareBracket, tags.separator],
    color: 'var(--json-punct)',
  },
]);

const hooklabEditorTheme = EditorView.theme({
  '&': {
    backgroundColor: 'var(--bg)',
    color: 'var(--fg)',
    fontFamily: 'var(--font-mono)',
    fontSize: '12px',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.6',
    maxHeight: 'var(--cm-max-height, 460px)',
  },
  '.cm-content': {
    minHeight: 'var(--cm-min-height, 260px)',
    padding: '10px 0',
    caretColor: 'var(--accent)',
  },
  '.cm-line': {
    padding: '0 12px',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent)',
    borderLeftWidth: '2px',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-elevated)',
    color: 'var(--fg-muted)',
    borderRight: '1px solid var(--border)',
    userSelect: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    padding: '0 8px 0 10px',
    minWidth: '34px',
    fontSize: '11px',
  },
  '.cm-foldGutter .cm-gutterElement': {
    padding: '0 4px',
    cursor: 'pointer',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--bg-muted)',
    color: 'var(--fg)',
  },
  '.cm-activeLine': {
    backgroundColor: 'color-mix(in srgb, var(--bg-muted) 55%, transparent)',
  },
  '.cm-selectionBackground, ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 20%, transparent)',
  },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 26%, transparent)',
  },
  '.cm-matchingBracket, .cm-nonmatchingBracket': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 18%, transparent)',
    outline: '1px solid color-mix(in srgb, var(--accent) 45%, transparent)',
    borderRadius: '2px',
  },
  '.cm-placeholder': {
    color: 'var(--fg-muted)',
    fontStyle: 'italic',
  },
  '.cm-lintRange-error': {
    backgroundImage: 'none',
    textDecoration: 'underline wavy #fb7185',
    textUnderlineOffset: '3px',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--bg-elevated)',
    border: '1px solid var(--border-strong)',
    color: 'var(--fg)',
    borderRadius: '6px',
    fontFamily: 'var(--font-sans)',
    fontSize: '12px',
  },
  '.cm-tooltip-lint': {
    padding: '4px 8px',
  },
});

function buildLanguageExtensions(mode: CodeEditorMode): Extension {
  if (mode === 'json') {
    return [json(), linter(jsonParseLinter()), lintGutter()];
  }
  return [];
}

export function CodeEditor({
  value,
  onChange,
  mode = 'json',
  readOnly = false,
  placeholder,
  minHeight = '260px',
  maxHeight = '460px',
  ariaLabel = 'Payload editor',
  className,
}: CodeEditorProps) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const viewRef = React.useRef<EditorView | null>(null);
  const onChangeRef = React.useRef(onChange);
  const initialValueRef = React.useRef(value);
  const initialModeRef = React.useRef(mode);
  const initialReadOnlyRef = React.useRef(readOnly);
  const initialPlaceholderRef = React.useRef(placeholder);

  const languageCompartmentRef = React.useRef<Compartment | null>(null);
  const readOnlyCompartmentRef = React.useRef<Compartment | null>(null);
  const placeholderCompartmentRef = React.useRef<Compartment | null>(null);

  React.useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  React.useEffect(() => {
    const container = hostRef.current;
    if (!container) {
      return;
    }

    const languageCompartment = new Compartment();
    const readOnlyCompartment = new Compartment();
    const placeholderCompartment = new Compartment();
    languageCompartmentRef.current = languageCompartment;
    readOnlyCompartmentRef.current = readOnlyCompartment;
    placeholderCompartmentRef.current = placeholderCompartment;

    const state = EditorState.create({
      doc: initialValueRef.current,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...lintKeymap,
          indentWithTab,
        ]),
        hooklabEditorTheme,
        syntaxHighlighting(hooklabHighlightStyle),
        languageCompartment.of(buildLanguageExtensions(initialModeRef.current)),
        readOnlyCompartment.of([
          EditorState.readOnly.of(initialReadOnlyRef.current),
          EditorView.editable.of(!initialReadOnlyRef.current),
        ]),
        placeholderCompartment.of(
          initialPlaceholderRef.current ? [cmPlaceholder(initialPlaceholderRef.current)] : [],
        ),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: container,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [ariaLabel]);

  React.useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: {
          from: 0,
          to: current.length,
          insert: value,
        },
      });
    }
  }, [value]);

  React.useEffect(() => {
    const view = viewRef.current;
    const compartment = languageCompartmentRef.current;
    if (!view || !compartment) {
      return;
    }
    view.dispatch({
      effects: compartment.reconfigure(buildLanguageExtensions(mode)),
    });
  }, [mode]);

  React.useEffect(() => {
    const view = viewRef.current;
    const compartment = readOnlyCompartmentRef.current;
    if (!view || !compartment) {
      return;
    }
    view.dispatch({
      effects: compartment.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    });
  }, [readOnly]);

  React.useEffect(() => {
    const view = viewRef.current;
    const compartment = placeholderCompartmentRef.current;
    if (!view || !compartment) {
      return;
    }
    view.dispatch({
      effects: compartment.reconfigure(placeholder ? [cmPlaceholder(placeholder)] : []),
    });
  }, [placeholder]);

  return (
    <div
      ref={hostRef}
      style={
        {
          '--cm-min-height': minHeight,
          '--cm-max-height': maxHeight,
        } as React.CSSProperties
      }
      className={cn(
        'overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg)] transition-colors focus-within:border-emerald-500/60 focus-within:ring-2 focus-within:ring-emerald-500/20',
        readOnly && 'opacity-75',
        className,
      )}
    />
  );
}
