'use client';

import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  ListTree,
} from 'lucide-react';
import * as React from 'react';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/components/ui/copy-button';
import { cn } from '@/lib/utils';

type ViewMode = 'tree' | 'raw';

interface JsonTreeViewerProps {
  value: unknown;
  rawText: string;
}

interface NodeProps {
  name?: string;
  value: unknown;
  depth: number;
  isLast: boolean;
  defaultExpandedDepth: number;
  collapseSignal: number;
}

function renderPrimitiveValue(value: unknown): React.ReactNode {
  if (value === null) {
    return <span className="text-[var(--json-null)]">null</span>;
  }
  if (typeof value === 'boolean') {
    return <span className="text-[var(--json-boolean)]">{String(value)}</span>;
  }
  if (typeof value === 'number') {
    return <span className="text-[var(--json-number)]">{String(value)}</span>;
  }
  if (typeof value === 'string') {
    return <span className="break-all text-[var(--json-string)]">&quot;{value}&quot;</span>;
  }
  return <span className="text-[var(--fg-secondary)]">{String(value)}</span>;
}

function JsonNode({ name, value, depth, isLast, defaultExpandedDepth, collapseSignal }: NodeProps) {
  const isArray = Array.isArray(value);
  const isObject = typeof value === 'object' && value !== null && !isArray;
  const isCollection = isArray || isObject;

  const [expanded, setExpanded] = React.useState(depth < defaultExpandedDepth);

  React.useEffect(() => {
    setExpanded(depth < defaultExpandedDepth);
  }, [defaultExpandedDepth, collapseSignal, depth]);

  const comma = isLast ? null : <span className="text-[var(--json-punct)]">,</span>;

  if (!isCollection) {
    return (
      <div className="group/row flex items-start rounded px-1.5 py-[1px] hover:bg-[var(--bg-muted)]/60">
        <span className="inline-block w-4 shrink-0" />
        <div className="min-w-0 flex-1 font-mono text-[12px] leading-[1.6]">
          {name !== undefined ? (
            <>
              <span className="text-[var(--json-key)]">&quot;{name}&quot;</span>
              <span className="text-[var(--json-punct)]">: </span>
            </>
          ) : null}
          {renderPrimitiveValue(value)}
          {comma}
        </div>
      </div>
    );
  }

  const entries: Array<[string | undefined, unknown]> = isArray
    ? (value as unknown[]).map((item) => [undefined, item])
    : Object.entries(value as Record<string, unknown>);

  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';
  const empty = entries.length === 0;
  const summaryLabel = isArray
    ? `${entries.length} ${entries.length === 1 ? 'item' : 'items'}`
    : `${entries.length} ${entries.length === 1 ? 'key' : 'keys'}`;

  if (empty) {
    return (
      <div className="flex items-start rounded px-1.5 py-[1px] hover:bg-[var(--bg-muted)]/60">
        <span className="inline-block w-4 shrink-0" />
        <div className="font-mono text-[12px] leading-[1.6]">
          {name !== undefined ? (
            <>
              <span className="text-[var(--json-key)]">&quot;{name}&quot;</span>
              <span className="text-[var(--json-punct)]">: </span>
            </>
          ) : null}
          <span className="text-[var(--json-punct)]">
            {openBracket}
            {closeBracket}
          </span>
          {comma}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="group/row flex items-start rounded px-1.5 py-[1px] hover:bg-[var(--bg-muted)]/60">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-label={expanded ? 'Collapse node' : 'Expand node'}
          className="mt-[3px] flex h-3.5 w-4 shrink-0 items-center justify-center rounded text-[var(--fg-muted)] hover:text-[var(--fg)]"
        >
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </button>

        <div className="min-w-0 flex-1 font-mono text-[12px] leading-[1.6]">
          {name !== undefined ? (
            <>
              <span className="text-[var(--json-key)]">&quot;{name}&quot;</span>
              <span className="text-[var(--json-punct)]">: </span>
            </>
          ) : null}
          <span className="text-[var(--json-punct)]">{openBracket}</span>
          {!expanded ? (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="mx-1 rounded bg-[var(--bg-muted)] px-1.5 py-0.2 font-mono text-[11px] text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)]"
            >
              {summaryLabel}
            </button>
          ) : null}
          {!expanded ? (
            <>
              <span className="text-[var(--json-punct)]">{closeBracket}</span>
              {comma}
            </>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <>
          <div className="ml-[11px] border-l border-[var(--border)] pl-2.5">
            {entries.map(([childKey, childValue], index) => (
              <JsonNode
                key={childKey ?? String(index)}
                name={childKey}
                value={childValue}
                depth={depth + 1}
                isLast={index === entries.length - 1}
                defaultExpandedDepth={defaultExpandedDepth}
                collapseSignal={collapseSignal}
              />
            ))}
          </div>
          <div className="flex items-start px-1.5 py-[1px]">
            <span className="inline-block w-4 shrink-0" />
            <span className="font-mono text-[12px] leading-[1.6] text-[var(--json-punct)]">
              {closeBracket}
            </span>
            {comma}
          </div>
        </>
      ) : null}
    </div>
  );
}

export function JsonTreeViewer({ value, rawText }: JsonTreeViewerProps) {
  const [viewMode, setViewMode] = React.useState<ViewMode>('tree');
  const [defaultExpandedDepth, setDefaultExpandedDepth] = React.useState(4);
  const [collapseSignal, setCollapseSignal] = React.useState(0);

  const formattedJson = React.useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return rawText;
    }
  }, [value, rawText]);

  const lines = React.useMemo(() => formattedJson.split('\n'), [formattedJson]);

  const highlightJsonLine = React.useCallback((line: string): React.ReactNode => {
    const tokenRegex =
      /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|[{}[\],:])/g;
    const nodes: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let keyIdx = 0;

    while ((match = tokenRegex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        nodes.push(line.slice(lastIndex, match.index));
      }
      const token = match[0];
      const isKey = Boolean(match[2]);
      let colorClass = 'text-[var(--json-punct)]';
      if (isKey) {
        const colonIdx = token.lastIndexOf(':');
        const keyPart = token.slice(0, colonIdx);
        const restPart = token.slice(colonIdx);
        nodes.push(
          <span key={keyIdx++} className="text-[var(--json-key)]">
            {keyPart}
          </span>,
          <span key={keyIdx++} className="text-[var(--json-punct)]">
            {restPart}
          </span>,
        );
        lastIndex = tokenRegex.lastIndex;
        continue;
      } else if (token.startsWith('"')) {
        colorClass = 'text-[var(--json-string)]';
      } else if (token === 'true' || token === 'false') {
        colorClass = 'text-[var(--json-boolean)]';
      } else if (token === 'null') {
        colorClass = 'text-[var(--json-null)]';
      } else if (/^-?\d/.test(token)) {
        colorClass = 'text-[var(--json-number)]';
      }
      nodes.push(
        <span key={keyIdx++} className={colorClass}>
          {token}
        </span>,
      );
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < line.length) {
      nodes.push(line.slice(lastIndex));
    }

    return nodes.length > 0 ? nodes : line;
  }, []);

  return (
    <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--bg-muted)]/40 px-3 py-2">
        <div className="inline-flex rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('tree')}
            className={cn(
              'inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors',
              viewMode === 'tree'
                ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
            )}
          >
            <ListTree className="h-3 w-3" />
            <span>Tree</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('raw')}
            className={cn(
              'inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium transition-colors',
              viewMode === 'raw'
                ? 'bg-[var(--bg-subtle)] text-[var(--fg)]'
                : 'text-[var(--fg-muted)] hover:text-[var(--fg)]',
            )}
          >
            <Code2 className="h-3 w-3" />
            <span>Pretty</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {viewMode === 'tree' ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setDefaultExpandedDepth(99);
                  setCollapseSignal((s) => s + 1);
                }}
              >
                <ChevronsUpDown className="h-3 w-3" />
                <span>Expand</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setDefaultExpandedDepth(1);
                  setCollapseSignal((s) => s + 1);
                }}
              >
                <ChevronsDownUp className="h-3 w-3" />
                <span>Collapse</span>
              </Button>
            </>
          ) : null}
          {rawText !== formattedJson ? (
            <CopyButton value={rawText} label="Copy Raw" variant="ghost" />
          ) : null}
          <CopyButton value={formattedJson} label="Copy JSON" />
        </div>
      </div>

      {/* Content */}
      <div className="max-h-[560px] overflow-auto p-3">
        {viewMode === 'tree' ? (
          <JsonNode
            value={value}
            depth={0}
            isLast
            defaultExpandedDepth={defaultExpandedDepth}
            collapseSignal={collapseSignal}
          />
        ) : (
          <div className="font-mono text-[12px] leading-[1.6]">
            {lines.map((line, idx) => (
              <div key={idx} className="flex gap-4 px-1 hover:bg-[var(--bg-muted)]/40">
                <span className="w-8 shrink-0 select-none text-right text-[var(--fg-muted)]/60 tabular-nums">
                  {idx + 1}
                </span>
                <pre className="whitespace-pre-wrap break-all text-[var(--fg-secondary)]">
                  {highlightJsonLine(line)}
                </pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
