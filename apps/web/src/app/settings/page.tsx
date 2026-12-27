import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-1 text-sm text-[var(--fg-muted)]">
            Project privacy, header redaction policy, and event retention configuration.
          </p>
        </div>
        <Badge>Phase 2</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Workspace Settings</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--fg-muted)]">
          Project settings and session controls will be wired in Phase 2.
        </CardContent>
      </Card>
    </div>
  );
}
