'use client';

import * as React from 'react';

export type StreamConnectionState = 'connecting' | 'live' | 'reconnecting' | 'paused';

export interface StreamEventPayload {
  type: string;
  eventId: string;
  projectId: string;
  endpointId: string;
}

interface UseEventStreamOptions {
  projectId: string | null;
  enabled: boolean;
  onEventCreated: (payload: StreamEventPayload) => void;
}

export function useEventStream({ projectId, enabled, onEventCreated }: UseEventStreamOptions) {
  const [status, setStatus] = React.useState<StreamConnectionState>(
    enabled ? 'connecting' : 'paused',
  );
  const callbackRef = React.useRef(onEventCreated);

  React.useEffect(() => {
    callbackRef.current = onEventCreated;
  }, [onEventCreated]);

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
        callbackRef.current(parsed);
      } catch {
        // Ignore malformed SSE payload frames.
      }
    };

    source.addEventListener('event.created', handleCreated);

    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) {
        setStatus('reconnecting');
      } else {
        setStatus('reconnecting');
      }
    };

    return () => {
      source.removeEventListener('event.created', handleCreated);
      source.close();
    };
  }, [projectId, enabled]);

  return { status };
}
