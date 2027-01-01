'use client';

import * as React from 'react';

export type StreamConnectionState = 'connecting' | 'live' | 'reconnecting' | 'paused';

export interface StreamEventPayload {
  type: 'event.created';
  eventId: string;
  projectId: string;
  endpointId: string;
}

export interface StreamAttemptPayload {
  type: 'attempt.updated';
  attemptId: string;
  eventId: string;
  projectId: string;
}

interface UseEventStreamOptions {
  projectId: string | null;
  enabled: boolean;
  onEventCreated?: (payload: StreamEventPayload) => void;
  onAttemptUpdated?: (payload: StreamAttemptPayload) => void;
}

export function useEventStream({
  projectId,
  enabled,
  onEventCreated,
  onAttemptUpdated,
}: UseEventStreamOptions) {
  const [status, setStatus] = React.useState<StreamConnectionState>(
    enabled ? 'connecting' : 'paused',
  );
  const createdCallbackRef = React.useRef(onEventCreated);
  const attemptCallbackRef = React.useRef(onAttemptUpdated);

  React.useEffect(() => {
    createdCallbackRef.current = onEventCreated;
  }, [onEventCreated]);

  React.useEffect(() => {
    attemptCallbackRef.current = onAttemptUpdated;
  }, [onAttemptUpdated]);

  React.useEffect(() => {
    if (!enabled || !projectId) {
      setStatus('paused');
      return;
    }

    setStatus('connecting');
    const source = new EventSource(`/api/v1/projects/${projectId}/events/stream`);

    source.onopen = () => {
      setStatus('live');
    };

    const handleCreated = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as StreamEventPayload;
        createdCallbackRef.current?.(parsed);
      } catch {
        // Ignore malformed SSE payload frames.
      }
    };

    const handleAttemptUpdated = (event: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(event.data) as StreamAttemptPayload;
        attemptCallbackRef.current?.(parsed);
      } catch {
        // Ignore malformed SSE payload frames.
      }
    };

    source.addEventListener('event.created', handleCreated);
    source.addEventListener('attempt.updated', handleAttemptUpdated);

    source.onerror = () => {
      setStatus('reconnecting');
    };

    return () => {
      source.removeEventListener('event.created', handleCreated);
      source.removeEventListener('attempt.updated', handleAttemptUpdated);
      source.close();
    };
  }, [projectId, enabled]);

  return { status };
}
